import type { ScreenShareTransport } from '../../../../shared/screen-share/screen-share-capture-types'
import type { ScreenShareLoopbackSignal } from '../../../../shared/screen-share/plugin-screen-share-protocol'

/** How the two loopback ends reach each other: main relays between the main and viewer windows. */
export type ScreenShareLoopbackSignalling = {
  send: (signal: ScreenShareLoopbackSignal) => Promise<void>
  onSignal: (listener: (signal: ScreenShareLoopbackSignal) => void) => () => void
}

// Chromium's MediaStreamTrackProcessor is not in TS's DOM lib yet.
declare global {
  var MediaStreamTrackProcessor:
    | (new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> })
    | undefined
}

type LoopbackMessage = { type: 'hello' } | { type: 'frame'; data: ArrayBuffer } | { type: 'bye' }

const FRAME_INTERVAL_MS = 100
const MAX_FRAME_WIDTH = 1280
const JPEG_QUALITY = 0.7
/** A publisher stops sending when no viewer said hello for this long. */
const VIEWER_TIMEOUT_MS = 5_000
const HELLO_INTERVAL_MS = 1_000
/** A viewer reports reconnecting after this long without a frame. */
const STALL_MS = 3_000

function readMessage(payload: unknown): LoopbackMessage | null {
  if (typeof payload !== 'object' || payload === null || !('type' in payload)) {
    return null
  }
  if (payload.type === 'hello' || payload.type === 'bye') {
    return { type: payload.type }
  }
  return payload.type === 'frame' && 'data' in payload && payload.data instanceof ArrayBuffer
    ? { type: 'frame', data: payload.data }
    : null
}

/** Tests hand out `loopback-expires-at:<ms>` tokens, refused once stale like a real server's. */
function refuseExpiredLoopbackToken(token: string): void {
  const expiresAt = /^loopback-expires-at:(\d+)$/.exec(token)?.[1]
  if (expiresAt && Date.now() > Number(expiresAt)) {
    throw new Error('The media token has expired.')
  }
}

async function encodeFrame(frame: VideoFrame): Promise<ArrayBuffer> {
  const scale = Math.min(1, MAX_FRAME_WIDTH / frame.displayWidth)
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(frame.displayWidth * scale)),
    Math.max(1, Math.round(frame.displayHeight * scale))
  )
  canvas.getContext('2d')?.drawImage(frame, 0, 0, canvas.width, canvas.height)
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY })
  return blob.arrayBuffer()
}

/**
 * Dev and test only: carries a share between this machine's windows as JPEG frames relayed by main,
 * about ten a second, so publish→view runs without a media server. Why not WebRTC: the main window
 * refuses non-proxied UDP (its plugin frames share the renderer), so a local peer pair never
 * connects. The room is the media URL; the token is not checked. It asks for media once per
 * connect and never reconnects, so it never asks again.
 */
export function createLoopbackScreenShareTransport(
  signalling: ScreenShareLoopbackSignalling
): ScreenShareTransport {
  return {
    kind: 'loopback',
    async publish({ getMedia, track }) {
      const { url, token } = await getMedia()
      refuseExpiredLoopbackToken(token)
      // Tests widen the window between the picker and a live share with `?publishDelayMs=`.
      const delayMs = Math.min(10_000, Number(new URL(url).searchParams.get('publishDelayMs')) || 0)
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
      const Processor = globalThis.MediaStreamTrackProcessor
      if (!Processor) {
        throw new Error('This renderer cannot read video frames.')
      }
      // A clone keeps the capture's own track untouched when this reader is cancelled.
      const source = track.clone()
      const reader = new Processor({ track: source }).readable.getReader()
      let viewerSeenAt = 0
      let lastSentAt = 0
      let stopped = false
      const off = signalling.onSignal((signal) => {
        if (signal.room === url && readMessage(signal.payload)?.type === 'hello') {
          viewerSeenAt = Date.now()
        }
      })
      const pump = async (): Promise<void> => {
        while (!stopped) {
          const { value: frame, done } = await reader.read()
          if (done || !frame) {
            return
          }
          const now = Date.now()
          if (now - viewerSeenAt > VIEWER_TIMEOUT_MS || now - lastSentAt < FRAME_INTERVAL_MS) {
            frame.close()
            continue
          }
          lastSentAt = now
          const data = await encodeFrame(frame).finally(() => frame.close())
          await signalling.send({ room: url, payload: { type: 'frame', data } }).catch(() => {})
        }
      }
      void pump().catch(() => {})
      return {
        stop: () => {
          stopped = true
          off()
          void reader.cancel().catch(() => {})
          source.stop()
          void signalling.send({ room: url, payload: { type: 'bye' } }).catch(() => {})
        }
      }
    },
    async subscribe({ getMedia, onTrack, onEnded, onStateChange }) {
      const { url, token } = await getMedia()
      refuseExpiredLoopbackToken(token)
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      const stream = canvas.captureStream()
      let lastFrameAt = 0
      let live = false
      let trackSent = false
      const say = (): void => {
        void signalling.send({ room: url, payload: { type: 'hello' } }).catch(() => {})
      }
      const hello = setInterval(() => {
        say()
        if (live && Date.now() - lastFrameAt > STALL_MS) {
          live = false
          onStateChange?.('reconnecting')
        }
      }, HELLO_INTERVAL_MS)
      const draw = async (data: ArrayBuffer): Promise<void> => {
        const image = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
        if (canvas.width !== image.width || canvas.height !== image.height) {
          canvas.width = image.width
          canvas.height = image.height
        }
        context?.drawImage(image, 0, 0)
        image.close()
        lastFrameAt = Date.now()
        const videoTrack = stream.getVideoTracks()[0]
        if (!trackSent && videoTrack) {
          trackSent = true
          onTrack(videoTrack)
        }
        if (!live) {
          live = true
          onStateChange?.('live')
        }
      }
      const off = signalling.onSignal((signal) => {
        const message = signal.room === url ? readMessage(signal.payload) : null
        if (message?.type === 'bye') {
          onEnded('remote-ended')
        } else if (message?.type === 'frame') {
          void draw(message.data).catch(() => {})
        }
      })
      say()
      return {
        stop: () => {
          clearInterval(hello)
          off()
          for (const videoTrack of stream.getTracks()) {
            videoTrack.stop()
          }
        }
      }
    }
  }
}
