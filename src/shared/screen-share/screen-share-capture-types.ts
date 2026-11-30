/** What the user picked: Orca's own window, or one pane of it. */
export type ScreenShareTarget = { target: 'window' } | { target: 'pane'; paneId: string }

export type ScreenShareEndReason =
  | 'stopped'
  | 'source-ended'
  | 'pane-closed'
  | 'pane-changed'
  | 'window-unloading'
  | 'replaced'

/** A live capture of the main window; stopping it ends the track for every consumer. */
export type ScreenShareCapture = {
  readonly id: number
  readonly track: MediaStreamTrack
  readonly target: ScreenShareTarget
  /** Names what is shared, for the sharing indicator. */
  readonly label: string
  stop: () => void
  /** Listener runs once when the capture ends; returns an unsubscribe. */
  onEnded: (listener: (reason: ScreenShareEndReason) => void) => () => void
}

/**
 * The seam a transport (LiveKit, later) implements: `attach` publishes the capture's track and
 * returns a detach that unpublishes it. Sinks never stop the track; ending is the capture's job.
 */
export type ScreenShareTrackSink = {
  attach: (capture: ScreenShareCapture) => () => void
}

/** A media server endpoint; the token is a secret held in memory only, never logged or stored. */
export type ScreenShareMediaEndpoint = { url: string; token: string }

/** Why a transport ended a publication or subscription on its own. */
export type ScreenShareTransportEndReason = 'disconnected' | 'remote-ended' | 'failed'

export type ScreenShareTransportState = 'live' | 'reconnecting'

export type ScreenShareTransportCallbacks = {
  /** Called once, when the transport gives up; not called after `stop()`. */
  onEnded: (reason: ScreenShareTransportEndReason) => void
  onStateChange?: (state: ScreenShareTransportState) => void
}

/**
 * Asks the owning plugin for a media server endpoint with a fresh token, each call a new request.
 * Rejects when the plugin does not answer in time or the share was withdrawn meanwhile.
 */
export type ScreenShareMediaSource = () => Promise<ScreenShareMediaEndpoint>

/**
 * Where a capture leaves the machine (LiveKit, later). One module implements it and registers it in
 * the renderer that holds the track; `publish` sends a live track, `subscribe` receives one. Both
 * call `getMedia` to connect, and again for every reconnect (tokens are short-lived), and resolve
 * once connected or reject when they cannot connect. `stop()` disconnects and must not stop the
 * published track: the capture owns it.
 */
export type ScreenShareTransport = {
  /** Names the implementation in diagnostics, e.g. `livekit` or `loopback`. */
  readonly kind: string
  publish: (
    request: ScreenShareTransportCallbacks & {
      getMedia: ScreenShareMediaSource
      track: MediaStreamTrack
    }
  ) => Promise<{ stop: () => void }>
  subscribe: (
    request: ScreenShareTransportCallbacks & {
      getMedia: ScreenShareMediaSource
      onTrack: (track: MediaStreamTrack) => void
    }
  ) => Promise<{ stop: () => void }>
}
