import type { PluginEventName } from '../../../shared/plugins/manifest/plugin-manifest'
import type {
  PluginScreenShareEndReason,
  ScreenShareViewerSession
} from '../../../shared/screen-share/plugin-screen-share-protocol'
import {
  closeScreenShareViewer,
  openScreenShareViewer
} from '../../window/screen-share-viewer-window'

type ViewerOwner = { pluginKey: string; shareId: string; ended: boolean }

/** The one viewer window a plugin opened, and `screen.view.ended` once for it. */
export function createPluginScreenShareViewers(
  emitToPlugin: (pluginKey: string, event: PluginEventName, payload: unknown) => void
): {
  open: (pluginKey: string, session: ScreenShareViewerSession) => void
  /** The plugin that owns the open viewer window, if any. */
  owner: () => string | null
  /** Closes the viewer for a plugin that went away. */
  closeForStoppedPlugin: () => void
} {
  let current: ViewerOwner | null = null
  const end = (viewer: ViewerOwner, reason: PluginScreenShareEndReason): void => {
    if (!viewer.ended) {
      viewer.ended = true
      emitToPlugin(viewer.pluginKey, 'screen.view.ended', { shareId: viewer.shareId, reason })
    }
  }
  return {
    open: (pluginKey, session) => {
      const viewer: ViewerOwner = { pluginKey, shareId: session.shareId, ended: false }
      openScreenShareViewer(session, {
        onState: (state) => {
          if (state === 'ended') {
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
    },
    // An ended viewer still shows its window until closed; it belongs to its plugin until then.
    owner: () => current?.pluginKey ?? null,
    closeForStoppedPlugin: () => {
      const viewer = current
      if (viewer) {
        end(viewer, 'plugin_stopped')
        closeScreenShareViewer('closed')
      }
    }
  }
}
