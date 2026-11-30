import type {
  PluginScreenShareStartResult,
  PluginScreenShareTarget
} from '../../../shared/screen-share/plugin-screen-share-protocol'
import type { ScreenShareMediaEndpoint } from '../../../shared/screen-share/screen-share-capture-types'

export type PluginScreenShareBroker = {
  isSupported: () => { supported: boolean; targets: PluginScreenShareTarget[]; transport: boolean }
  start: (
    input: {
      pluginKey: string
      pluginName: string
      shareId: string
      title: string
    },
    signal?: AbortSignal
  ) => Promise<PluginScreenShareStartResult>
  stop: (pluginKey: string, shareId: string) => boolean
  /** Closes this plugin's viewer of that share; false when it has none open. */
  stopView: (pluginKey: string, shareId: string) => boolean
  view: (input: {
    pluginKey: string
    pluginName: string
    shareId: string
    title: string
    sharerName: string | null
  }) => Promise<
    { opened: true } | { opened: false; reason: 'transport_unavailable' | 'unsupported' }
  >
  /** False for a request this plugin was not asked, or one already answered, expired or withdrawn. */
  provideMedia: (
    pluginKey: string,
    answer: { shareId: string; requestId: string; media: ScreenShareMediaEndpoint }
  ) => boolean
}

let broker: PluginScreenShareBroker | null = null

export function setPluginScreenShareBroker(next: PluginScreenShareBroker | null): void {
  broker = next
}

/** Null in a headless serve: no window can show Orca's picker. */
export function getPluginScreenShareBroker(): PluginScreenShareBroker | null {
  return broker
}
