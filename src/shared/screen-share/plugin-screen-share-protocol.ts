import type {
  PLUGIN_SCREEN_SHARE_END_REASONS,
  PLUGIN_SCREEN_SHARE_START_REFUSALS,
  PLUGIN_SCREEN_SHARE_TARGETS
} from '../plugins/workers/plugin-host-api-screen-share-methods'
import type { ScreenShareMediaEndpoint } from './screen-share-capture-types'

export type PluginScreenShareTarget = (typeof PLUGIN_SCREEN_SHARE_TARGETS)[number]
export type PluginScreenShareStartRefusal = (typeof PLUGIN_SCREEN_SHARE_START_REFUSALS)[number]
export type PluginScreenShareEndReason = (typeof PLUGIN_SCREEN_SHARE_END_REASONS)[number]

export type PluginScreenShareStartResult =
  | { started: true; target: PluginScreenShareTarget }
  | { started: false; reason: PluginScreenShareStartRefusal }

/** Main asks the main window to show its picker for a plugin; the token reaches only this renderer. */
export type PluginScreenShareStartRequest = {
  requestId: string
  shareId: string
  /** Plugin-controlled: shown boxed as data, never as Orca's wording. */
  pluginName: string
  title: string
  media: ScreenShareMediaEndpoint
}

export type PluginScreenShareStartReply = {
  requestId: string
  result: PluginScreenShareStartResult
}

export type PluginScreenShareEnded = { shareId: string; reason: PluginScreenShareEndReason }

export type PluginScreenShareStateChange = {
  shareId: string
  state: 'live' | 'reconnecting'
  target: PluginScreenShareTarget
}

/** What the viewer window shows and connects to; handed only to that window. */
export type ScreenShareViewerSession = {
  shareId: string
  /** Plugin-controlled, shown as data. */
  title: string
  sharerName: string | null
  pluginName: string
  media: ScreenShareMediaEndpoint
}

export type ScreenShareViewerState = 'connecting' | 'live' | 'reconnecting' | 'ended'

/** One dev loopback signalling message, relayed by main between the publisher and the viewer. */
export type ScreenShareLoopbackSignal = { room: string; payload: unknown }
