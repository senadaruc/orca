import type {
  PluginScreenShareEnded,
  PluginScreenShareStartReply,
  PluginScreenShareStartRequest,
  PluginScreenShareStateChange,
  ScreenShareLoopbackSignal
} from '../../shared/screen-share/plugin-screen-share-protocol'
import type { ScreenShareMediaEndpoint } from '../../shared/screen-share/screen-share-capture-types'

export type ScreenShareApi = {
  /** One-shot: lets the next getDisplayMedia from this window's top frame, within seconds, capture it. */
  registerCaptureIntent: () => Promise<boolean>
  /** Lets main restore background throttling once no capture runs. */
  reportCaptureEnded: () => Promise<void>
  /** Whether a media transport is installed in this window. */
  reportTransport: (available: boolean) => Promise<void>
  /** A plugin asks for a share; the window answers with `replyPluginStart` once the person decides. */
  onPluginStartRequest: (listener: (request: PluginScreenShareStartRequest) => void) => () => void
  replyPluginStart: (reply: PluginScreenShareStartReply) => Promise<void>
  /** Asks the plugin that owns this share for media (URL and a fresh token); rejects on timeout. */
  requestPluginMedia: (shareId: string) => Promise<ScreenShareMediaEndpoint>
  /** With `requestId`: close that picker; without: end the plugin's live share. */
  onPluginStop: (listener: (stop: { shareId: string; requestId?: string }) => void) => () => void
  reportPluginEnded: (ended: PluginScreenShareEnded) => Promise<void>
  reportPluginState: (change: PluginScreenShareStateChange) => Promise<void>
  /** Dev loopback transport only; main relays to the viewer window. */
  sendLoopbackSignal: (signal: ScreenShareLoopbackSignal) => Promise<void>
  onLoopbackSignal: (listener: (signal: ScreenShareLoopbackSignal) => void) => () => void
}
