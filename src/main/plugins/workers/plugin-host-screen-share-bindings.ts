import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import { getPluginScreenShareBroker } from '../screen-share/plugin-screen-share-broker-registry'
import type { PluginScreenShareStartResult } from '../../../shared/screen-share/plugin-screen-share-protocol'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'

const api = PLUGIN_HOST_API
const START_UNSUPPORTED: PluginScreenShareStartResult = { started: false, reason: 'unsupported' }

export const PLUGIN_SCREEN_SHARE_HANDLERS = {
  'screenShare.isSupported': bind(api['screenShare.isSupported'], async () => {
    const broker = getPluginScreenShareBroker()
    return broker ? broker.isSupported() : { supported: false, targets: [], transport: false }
  }),
  'screenShare.start': bind(api['screenShare.start'], async (params, { pluginId, scope }) => {
    const broker = getPluginScreenShareBroker()
    if (!broker) {
      return START_UNSUPPORTED
    }
    scope.assertActive()
    const result = await broker.start(
      {
        pluginKey: pluginId,
        pluginName: scope.pluginName ?? pluginId,
        shareId: params.shareId,
        title: params.title
      },
      scope.signal
    )
    try {
      // The picker can stay open for minutes; a plugin disabled meanwhile gets no share.
      scope.assertActive()
    } catch (error) {
      broker.stop(pluginId, params.shareId)
      throw error
    }
    return result
  }),
  'screenShare.stop': bind(api['screenShare.stop'], async (params, { pluginId }) => ({
    stopped: getPluginScreenShareBroker()?.stop(pluginId, params.shareId) ?? false
  })),
  'screenShare.view': bind(api['screenShare.view'], async (params, { pluginId, scope }) => {
    const broker = getPluginScreenShareBroker()
    if (!broker) {
      return { opened: false as const, reason: 'unsupported' as const }
    }
    scope.assertActive()
    return broker.view({
      pluginKey: pluginId,
      pluginName: scope.pluginName ?? pluginId,
      shareId: params.shareId,
      title: params.title,
      sharerName: params.sharerName ?? null
    })
  }),
  'screenShare.stopView': bind(api['screenShare.stopView'], async (params, { pluginId }) => ({
    stopped: getPluginScreenShareBroker()?.stopView(pluginId, params.shareId) ?? false
  })),
  'screenShare.provideMedia': bind(api['screenShare.provideMedia'], async (params, { pluginId }) =>
    getPluginScreenShareBroker()?.provideMedia(pluginId, params)
      ? { accepted: true as const }
      : { accepted: false as const, reason: 'unknown_request' as const }
  )
} satisfies Record<string, BoundPluginHostMethod>
