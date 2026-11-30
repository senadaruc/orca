import type * as LivekitClient from 'livekit-client'
import type { DisconnectReason, Room } from 'livekit-client'
import type {
  ScreenShareMediaSource,
  ScreenShareTransport,
  ScreenShareTransportCallbacks,
  ScreenShareTransportEndReason,
  ScreenShareTransportState
} from '../../../../shared/screen-share/screen-share-capture-types'
import { isAllowedScreenShareMediaUrl } from '../../../../shared/plugins/workers/plugin-host-api-screen-share-methods'

type Livekit = typeof LivekitClient

const MAX_WIDTH = 1920
const MAX_HEIGHT = 1080
const MAX_FRAME_RATE = 15
/** After LiveKit's own reconnect gave up: fresh joins, each with a fresh token, this far apart. */
const REJOIN_DELAYS_MS = [0, 2_000, 4_000, 8_000]
/** A viewer waits this long for the sharer's screen to come back (a sharer's fresh join). */
const PUBLISHER_RETURN_MS = 15_000

let livekitModule: Promise<Livekit> | null = null

/** Loaded with the first share or view, so the startup bundle never carries it. */
function loadLivekit(): Promise<Livekit> {
  livekitModule ??= import('livekit-client').then(
    (livekit) => {
      livekit.setLogLevel('warn')
      return livekit
    },
    (error: unknown) => {
      livekitModule = null
      throw error
    }
  )
  return livekitModule
}

/** A media URL LiveKit may connect to: Orca's allowed schemes, minus the dev loopback's. */
export function isLivekitMediaUrl(url: string): boolean {
  return isAllowedScreenShareMediaUrl(url) && new URL(url).protocol !== 'orca-loopback:'
}

/** Why the server ended this participant for good; anything else is worth a fresh join. */
function isFinalDisconnect(livekit: Livekit, reason: DisconnectReason | undefined): boolean {
  const { DisconnectReason: Reason } = livekit
  return (
    reason === Reason.CLIENT_INITIATED ||
    reason === Reason.PARTICIPANT_REMOVED ||
    reason === Reason.ROOM_DELETED ||
    reason === Reason.ROOM_CLOSED ||
    reason === Reason.DUPLICATE_IDENTITY
  )
}

type SessionControl = {
  setState: (state: ScreenShareTransportState) => void
  end: (reason: ScreenShareTransportEndReason) => void
}

/** What a publication or a subscription does in each Room it joins. */
type SessionRole = {
  autoSubscribe: boolean
  /** Wires the Room's events before it connects. */
  wire: (room: Room, livekit: Livekit, control: SessionControl) => void
  /** Runs once connected; the session is live when it resolves. */
  joined: (room: Room, livekit: Livekit) => Promise<void>
  /** Whether a reconnected Room shows anything yet. */
  isLive: () => boolean
  dispose: () => void
}

/** `getMedia` rejected: the plugin did not answer, or the share is over. */
class MediaUnavailableError extends Error {}

function withMediaErrors(getMedia: ScreenShareMediaSource): ScreenShareMediaSource {
  return () =>
    getMedia().catch((error: unknown) => {
      throw new MediaUnavailableError(error instanceof Error ? error.message : 'No media server.')
    })
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function openSession(
  request: ScreenShareTransportCallbacks & { getMedia: ScreenShareMediaSource },
  role: SessionRole
): Promise<{ stop: () => void }> {
  const livekit = await loadLivekit()
  let room: Room | null = null
  let finished = false
  let lastState: ScreenShareTransportState | null = null

  const teardown = (): void => {
    finished = true
    role.dispose()
    const current = room
    room = null
    void current?.disconnect().catch(() => {})
  }
  const control: SessionControl = {
    setState: (state) => {
      if (!finished && state !== lastState) {
        lastState = state
        request.onStateChange?.(state)
      }
    },
    end: (reason) => {
      if (!finished) {
        teardown()
        request.onEnded(reason)
      }
    }
  }

  const join = async (): Promise<Room> => {
    // Every join asks again: the token is short-lived, and LiveKit's own resume keeps the last one.
    const { url, token } = await request.getMedia()
    if (!isLivekitMediaUrl(url)) {
      throw new MediaUnavailableError('The media server URL is not one LiveKit may use.')
    }
    const next = new livekit.Room({
      adaptiveStream: false,
      dynacast: false,
      webAudioMix: false,
      stopLocalTrackOnUnpublish: true
    })
    role.wire(next, livekit, control)
    next.on(livekit.RoomEvent.Reconnecting, () => control.setState('reconnecting'))
    next.on(livekit.RoomEvent.Reconnected, () => {
      if (role.isLive()) {
        control.setState('live')
      }
    })
    next.on(livekit.RoomEvent.Disconnected, (reason) => {
      if (room === next) {
        room = null
        void rejoin(reason)
      }
    })
    try {
      await next.connect(url, token, { autoSubscribe: role.autoSubscribe })
      await role.joined(next, livekit)
      if (next.state !== livekit.ConnectionState.Connected) {
        throw new Error('The media server closed the connection while joining.')
      }
    } catch (error) {
      void next.disconnect().catch(() => {})
      throw error
    }
    return next
  }

  const adopt = (next: Room, first: boolean): void => {
    if (finished) {
      void next.disconnect().catch(() => {})
      return
    }
    room = next
    // A first join is live when it resolves: the caller learns that from the resolve, not a state.
    if (first && lastState === null && role.isLive()) {
      lastState = 'live'
    } else if (role.isLive()) {
      control.setState('live')
    }
  }

  const rejoin = async (reason: DisconnectReason | undefined): Promise<void> => {
    if (finished) {
      return
    }
    if (isFinalDisconnect(livekit, reason)) {
      control.end('remote-ended')
      return
    }
    control.setState('reconnecting')
    for (const delayMs of REJOIN_DELAYS_MS) {
      await sleep(delayMs)
      if (finished) {
        return
      }
      let next: Room
      try {
        next = await join()
      } catch (error) {
        if (error instanceof MediaUnavailableError) {
          control.end('failed')
          return
        }
        continue
      }
      adopt(next, false)
      return
    }
    control.end('disconnected')
  }

  try {
    adopt(await join(), true)
  } catch (error) {
    teardown()
    throw error
  }
  return { stop: teardown }
}

function publisherRole(track: MediaStreamTrack): SessionRole {
  const clones = new Set<MediaStreamTrack>()
  let published = false
  // Belt and braces: a capture that ended takes every copy published from it along.
  const watch = setInterval(() => {
    if (track.readyState === 'ended') {
      for (const clone of clones) {
        clone.stop()
      }
    }
  }, 1_000)
  return {
    autoSubscribe: false,
    wire: () => {},
    async joined(room, livekit) {
      // Each Room publishes its own copy and stops it on leaving; the capture's track stays untouched.
      const clone = track.clone()
      clones.add(clone)
      // Holds for VP8/H264; LiveKit sets VP9 screen shares to `motion` itself (its L1T3 workaround).
      clone.contentHint = 'text'
      try {
        await clone
          .applyConstraints({
            width: { max: MAX_WIDTH },
            height: { max: MAX_HEIGHT },
            frameRate: { max: MAX_FRAME_RATE }
          })
          .catch(() => {})
        await room.localParticipant.publishTrack(clone, {
          source: livekit.Track.Source.ScreenShare,
          videoCodec: 'vp9',
          simulcast: false,
          screenShareEncoding: livekit.ScreenSharePresets.h1080fps15.encoding,
          degradationPreference: 'maintain-resolution'
        })
        published = true
      } catch (error) {
        clone.stop()
        clones.delete(clone)
        throw error
      }
    },
    isLive: () => published,
    dispose: () => {
      clearInterval(watch)
      for (const clone of clones) {
        clone.stop()
      }
      clones.clear()
    }
  }
}

function viewerRole(onTrack: (track: MediaStreamTrack) => void): SessionRole {
  let shown: MediaStreamTrack | null = null
  let returnTimer: ReturnType<typeof setTimeout> | undefined
  return {
    autoSubscribe: true,
    wire(room, livekit, control) {
      const { RoomEvent, Track } = livekit
      room.on(RoomEvent.TrackSubscribed, (track, publication) => {
        if (publication.source !== Track.Source.ScreenShare || track.kind !== Track.Kind.Video) {
          return
        }
        clearTimeout(returnTimer)
        shown = track.mediaStreamTrack
        onTrack(shown)
        control.setState('live')
      })
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.mediaStreamTrack !== shown) {
          return
        }
        shown = null
        control.setState('reconnecting')
        clearTimeout(returnTimer)
        returnTimer = setTimeout(() => control.end('remote-ended'), PUBLISHER_RETURN_MS)
      })
    },
    joined: async () => {},
    isLive: () => shown !== null,
    dispose: () => clearTimeout(returnTimer)
  }
}

/** Sends and receives a share through a LiveKit server; the module loads on first use. */
export const livekitScreenShareTransport: ScreenShareTransport = {
  kind: 'livekit',
  publish: ({ getMedia, track, onEnded, onStateChange }) =>
    openSession(
      { getMedia: withMediaErrors(getMedia), onEnded, onStateChange },
      publisherRole(track)
    ),
  subscribe: ({ getMedia, onTrack, onEnded, onStateChange }) =>
    openSession(
      { getMedia: withMediaErrors(getMedia), onEnded, onStateChange },
      viewerRole(onTrack)
    )
}
