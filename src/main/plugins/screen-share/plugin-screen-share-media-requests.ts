import { randomUUID } from 'node:crypto'
import type { PluginEventName } from '../../../shared/plugins/manifest/plugin-manifest'
import { PLUGIN_SCREEN_SHARE_MEDIA_TIMEOUT_MS } from '../../../shared/plugins/workers/plugin-host-api-screen-share-methods'
import type { ScreenShareMediaEndpoint } from '../../../shared/screen-share/screen-share-capture-types'

export type ScreenShareMediaRole = 'publisher' | 'viewer'

type OpenRequest = {
  pluginKey: string
  shareId: string
  role: ScreenShareMediaRole
  resolve: (media: ScreenShareMediaEndpoint) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const EVENT_BY_ROLE: Record<ScreenShareMediaRole, PluginEventName> = {
  publisher: 'screen.share.media_needed',
  viewer: 'screen.view.media_needed'
}

/**
 * Media is asked for when it is needed, never held ahead: each ask is one request to the plugin
 * that owns the share or viewer, answered once by that plugin within the timeout. Tokens pass
 * through to the asking renderer and are never kept here after the answer.
 */
export function createPluginScreenShareMediaRequests(
  emitToPlugin: (pluginKey: string, event: PluginEventName, payload: unknown) => void,
  timeoutMs = PLUGIN_SCREEN_SHARE_MEDIA_TIMEOUT_MS
): {
  ask: (owner: {
    pluginKey: string
    shareId: string
    role: ScreenShareMediaRole
  }) => Promise<ScreenShareMediaEndpoint>
  answer: (
    pluginKey: string,
    answer: { shareId: string; requestId: string; media: ScreenShareMediaEndpoint }
  ) => boolean
  /** Withdraws every open ask for that share and role: cancellation wins over a late answer. */
  cancel: (shareId: string, role: ScreenShareMediaRole) => void
} {
  const open = new Map<string, OpenRequest>()
  const close = (requestId: string): OpenRequest | null => {
    const request = open.get(requestId) ?? null
    if (request) {
      open.delete(requestId)
      clearTimeout(request.timer)
    }
    return request
  }
  return {
    ask: ({ pluginKey, shareId, role }) =>
      new Promise((resolve, reject) => {
        const requestId = randomUUID()
        const timer = setTimeout(() => {
          close(requestId)?.reject(new Error('The plugin did not provide media in time.'))
        }, timeoutMs)
        open.set(requestId, { pluginKey, shareId, role, resolve, reject, timer })
        emitToPlugin(pluginKey, EVENT_BY_ROLE[role], { shareId, requestId })
      }),
    answer: (pluginKey, { shareId, requestId, media }) => {
      const request = open.get(requestId)
      // Another plugin's request reads as unknown: nothing tells it the request exists.
      if (!request || request.pluginKey !== pluginKey || request.shareId !== shareId) {
        return false
      }
      close(requestId)?.resolve(media)
      return true
    },
    cancel: (shareId, role) => {
      for (const [requestId, request] of open) {
        if (request.shareId === shareId && request.role === role) {
          close(requestId)?.reject(new Error('The share was withdrawn.'))
        }
      }
    }
  }
}
