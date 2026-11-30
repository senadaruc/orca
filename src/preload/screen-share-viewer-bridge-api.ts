import type {
  ScreenShareLoopbackSignal,
  ScreenShareViewerSession,
  ScreenShareViewerState
} from '../shared/screen-share/plugin-screen-share-protocol'

/** All the screen share viewer window gets: its own session, its state, and closing itself. */
export type ScreenShareViewerBridge = {
  getSession: () => Promise<ScreenShareViewerSession | null>
  reportState: (state: ScreenShareViewerState) => Promise<void>
  close: () => Promise<void>
  /** Dev loopback transport only. */
  sendLoopbackSignal: (signal: ScreenShareLoopbackSignal) => Promise<void>
  onLoopbackSignal: (listener: (signal: ScreenShareLoopbackSignal) => void) => () => void
}
