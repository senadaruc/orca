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
