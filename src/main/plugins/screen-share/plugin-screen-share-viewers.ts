import { ipcMain } from 'electron'
import type { PluginEventName } from '../../../shared/plugins/manifest/plugin-manifest'
import {
  PLUGIN_SCREEN_SHARE_MEDIA_TIMEOUT_MS,
  PLUGIN_SCREEN_SHARE_VIEWER_CONNECT_TIMEOUT_MS
} from '../../../shared/plugins/workers/plugin-host-api-screen-share-methods'
import type {
  PluginScreenShareEndReason,
  ScreenShareViewerSession
} from '../../../shared/screen-share/plugin-screen-share-protocol'
import { SCREEN_SHARE_VIEWER_MEDIA_CHANNEL } from '../../../shared/screen-share/screen-share-ipc-channels'
import {
  closeScreenShareViewer,
  isScreenShareViewerSender,
  openScreenShareViewer,
  setScreenShareViewerRoom
} from '../../window/screen-share-viewer-window'
import type { createPluginScreenShareMediaRequests } from './plugin-screen-share-media-requests'

type ViewerOwner = {
  pluginKey: string
  shareId: string
  ended: boolean
  /** Settles once: true when the viewer got its first media, false when it could not. */
  settleFirstMedia: (connected: boolean) => void
  /** Ends a viewer that never shows a track. */
  connectTimer?: ReturnType<typeof setTimeout>
}

// Room for the viewer window to load before it asks for media.
const VIEWER_LOAD_ALLOWANCE_MS = 15_000

/** The one viewer window a plugin opened, its media asks, and `screen.view.ended` once for it. */
export function createPluginScreenShareViewers(
  emitToPlugin: (pluginKey: string, event: PluginEventName, payload: unknown) => void,
  media: ReturnType<typeof createPluginScreenShareMediaRequests>
): {
  /** Resolves true once the viewer has its media; false closes it (no answer, or it closed). */
  open: (pluginKey: string, session: ScreenShareViewerSession) => Promise<boolean>
  /** The plugin that owns the open viewer window, if any. */
  owner: () => string | null
  /** Closes the viewer for a plugin that went away. */
  closeForStoppedPlugin: () => void
  /** Closes this plugin's viewer of that share; false when it has none open. */
  stopView: (pluginKey: string, shareId: string) => boolean
} {
  let current: ViewerOwner | null = null
  const end = (viewer: ViewerOwner, reason: PluginScreenShareEndReason): void => {
    clearTimeout(viewer.connectTimer)
    if (!viewer.ended) {
      viewer.ended = true
      emitToPlugin(viewer.pluginKey, 'screen.view.ended', { shareId: viewer.shareId, reason })
    }
    viewer.settleFirstMedia(false)
    media.cancel(viewer.shareId, 'viewer')
  }
  const endAndClose = (viewer: ViewerOwner, reason: PluginScreenShareEndReason): void => {
    end(viewer, reason)
    if (current === viewer) {
      closeScreenShareViewer('closed')
    }
  }

  ipcMain.removeHandler(SCREEN_SHARE_VIEWER_MEDIA_CHANNEL)
  // The viewer's token goes to the viewer window's own top frame only.
  ipcMain.handle(SCREEN_SHARE_VIEWER_MEDIA_CHANNEL, async (event) => {
    const viewer = current
    if (!viewer || viewer.ended || !isScreenShareViewerSender(event)) {
      throw new Error('This window has no viewer waiting for media.')
    }
    try {
      const answer = await media.ask({
        pluginKey: viewer.pluginKey,
        shareId: viewer.shareId,
        role: 'viewer'
      })
      setScreenShareViewerRoom(event.sender, answer.url)
      viewer.settleFirstMedia(true)
      return answer
    } catch (error) {
      viewer.settleFirstMedia(false)
      throw error
    }
  })

  return {
    open: (pluginKey, session) =>
      new Promise((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const viewer: ViewerOwner = {
          pluginKey,
          shareId: session.shareId,
          ended: false,
          settleFirstMedia: (connected) => {
            if (settled) {
              return
            }
            settled = true
            clearTimeout(timer)
            if (!connected && current === viewer) {
              // The plugin hears this as the `view` result, not as an ended viewer.
              viewer.ended = true
              closeScreenShareViewer('closed')
            }
            resolve(connected)
          }
        }
        timer = setTimeout(
          () => viewer.settleFirstMedia(false),
          PLUGIN_SCREEN_SHARE_MEDIA_TIMEOUT_MS + VIEWER_LOAD_ALLOWANCE_MS
        )
        // Bounded: a viewer that never shows a track (the share already gone) does not wait forever.
        viewer.connectTimer = setTimeout(
          () => endAndClose(viewer, 'transport_ended'),
          PLUGIN_SCREEN_SHARE_VIEWER_CONNECT_TIMEOUT_MS
        )
        openScreenShareViewer(session, {
          onState: (state) => {
            if (state === 'live') {
              clearTimeout(viewer.connectTimer)
            } else if (state === 'ended') {
              end(viewer, 'transport_ended')
            }
          },
          onClosed: (reason) => {
            if (current === viewer) {
              current = null
            }
            end(viewer, reason === 'replaced' ? 'replaced' : 'stopped_by_user')
          }
        })
        current = viewer
      }),
    // An ended viewer still shows its window until closed; it belongs to its plugin until then.
    owner: () => current?.pluginKey ?? null,
    closeForStoppedPlugin: () => {
      if (current) {
        endAndClose(current, 'plugin_stopped')
      }
    },
    stopView: (pluginKey, shareId) => {
      const viewer = current
      if (!viewer || viewer.pluginKey !== pluginKey || viewer.shareId !== shareId) {
        return false
      }
      endAndClose(viewer, 'stopped_by_plugin')
      return true
    }
  }
}
