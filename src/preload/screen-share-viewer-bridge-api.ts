import type {
  ScreenShareLoopbackSignal,
  ScreenShareViewerSession,
  ScreenShareViewerState
} from '../shared/screen-share/plugin-screen-share-protocol'
import type { ScreenShareMediaEndpoint } from '../shared/screen-share/screen-share-capture-types'

/** All the screen share viewer window gets: its own session, its state, and closing itself. */
export type ScreenShareViewerBridge = {
  getSession: () => Promise<ScreenShareViewerSession | null>
  /** Asks the plugin that opened this viewer for media (URL and a fresh token). */
  requestMedia: () => Promise<ScreenShareMediaEndpoint>
  reportState: (state: ScreenShareViewerState) => Promise<void>
  close: () => Promise<void>
  /** Dev loopback transport only. */
  sendLoopbackSignal: (signal: ScreenShareLoopbackSignal) => Promise<void>
  onLoopbackSignal: (listener: (signal: ScreenShareLoopbackSignal) => void) => () => void
}
