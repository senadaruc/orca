import { randomUUID } from 'node:crypto'
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { PluginEventName } from '../../../shared/plugins/manifest/plugin-manifest'
import {
  PLUGIN_SCREEN_SHARE_END_REASONS,
  PLUGIN_SCREEN_SHARE_START_REFUSALS,
  PLUGIN_SCREEN_SHARE_TARGETS
} from '../../../shared/plugins/workers/plugin-host-api-screen-share-methods'
import type {
  PluginScreenShareEndReason,
  PluginScreenShareStartResult,
  PluginScreenShareTarget,
  ScreenShareViewerSession
} from '../../../shared/screen-share/plugin-screen-share-protocol'
import type { ScreenShareMediaEndpoint } from '../../../shared/screen-share/screen-share-capture-types'
import {
  SCREEN_SHARE_PLUGIN_ENDED_CHANNEL,
  SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL,
  SCREEN_SHARE_PLUGIN_START_REQUEST_CHANNEL,
  SCREEN_SHARE_PLUGIN_STATE_CHANNEL,
  SCREEN_SHARE_PLUGIN_STOP_CHANNEL,
  SCREEN_SHARE_TRANSPORT_CHANNEL
} from '../../../shared/screen-share/screen-share-ipc-channels'
import { isTrustedUIRenderer } from '../../ipc/ui'
import { openScreenShareViewer } from '../../window/screen-share-viewer-window'
import { installScreenShareLoopbackRelay } from './screen-share-loopback-relay'

export type PluginScreenShareBroker = {
  isSupported: () => { supported: boolean; targets: PluginScreenShareTarget[]; transport: boolean }
  start: (
    input: {
      pluginKey: string
      pluginName: string
      shareId: string
      title: string
      media: ScreenShareMediaEndpoint
    },
    signal?: AbortSignal
  ) => Promise<PluginScreenShareStartResult>
  stop: (pluginKey: string, shareId: string) => boolean
  view: (input: {
    pluginKey: string
    pluginName: string
    shareId: string
    title: string
    sharerName: string | null
    media: ScreenShareMediaEndpoint
  }) => { opened: true } | { opened: false; reason: 'transport_unavailable' | 'unsupported' }
}

let broker: PluginScreenShareBroker | null = null

/** Null in a headless serve: no window can show Orca's picker. */
export function getPluginScreenShareBroker(): PluginScreenShareBroker | null {
  return broker
}

type PendingStart = {
  requestId: string
  pluginKey: string
  shareId: string
  settle: (result: PluginScreenShareStartResult) => void
}
type ActiveShare = { pluginKey: string; shareId: string; target: PluginScreenShareTarget }
type ActiveViewer = { pluginKey: string; shareId: string; ended: boolean }

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((candidate) => candidate === value)
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

/**
 * Plugins ask; Orca's main window decides. A start shows the window's own picker, and only the
 * person's choice there starts a capture. Media tokens pass through in memory to the one renderer
 * that connects (the main window to publish, the viewer window to view) and are never logged.
 */
export function installPluginScreenShareBroker(options: {
  getMainWindow: () => BrowserWindow | null
  emitToPlugin: (pluginKey: string, event: PluginEventName, payload: unknown) => void
  /** Dev builds relay the loopback test transport's signalling. */
  relayLoopbackSignals: boolean
}): void {
  let transportAvailable = false
  let pending: PendingStart | null = null
  let active: ActiveShare | null = null
  const watched = new WeakSet<WebContents>()

  const mainContents = (): WebContents | null => {
    const window = options.getMainWindow()
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) {
      return null
    }
    watchMainContents(window.webContents)
    return window.webContents
  }
  const fromMainWindow = (event: IpcMainInvokeEvent): boolean =>
    event.sender === mainContents() &&
    isTrustedUIRenderer(event.sender) &&
    event.senderFrame === event.sender.mainFrame

  const endActive = (reason: PluginScreenShareEndReason): void => {
    const ended = active
    active = null
    if (ended) {
      options.emitToPlugin(ended.pluginKey, 'screen.share.ended', {
        shareId: ended.shareId,
        reason
      })
    }
  }
  const settlePending = (result: PluginScreenShareStartResult): void => {
    const waiting = pending
    pending = null
    waiting?.settle(result)
  }
  // A reload or crash takes the picker, the capture and the transport down with the page.
  function watchMainContents(contents: WebContents): void {
    if (watched.has(contents)) {
      return
    }
    watched.add(contents)
    const reset = (): void => {
      transportAvailable = false
      settlePending({ started: false, reason: 'cancelled' })
      endActive('window_closed')
    }
    contents.on('did-start-loading', () => {
      if (!contents.isDestroyed() && contents.isLoadingMainFrame()) {
        reset()
      }
    })
    contents.on('render-process-gone', reset)
    contents.once('destroyed', reset)
  }

  ipcMain.removeHandler(SCREEN_SHARE_TRANSPORT_CHANNEL)
  ipcMain.handle(SCREEN_SHARE_TRANSPORT_CHANNEL, (event, available: unknown) => {
    if (fromMainWindow(event)) {
      transportAvailable = available === true
    }
  })
  ipcMain.removeHandler(SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL)
  ipcMain.handle(SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL, (event, reply: unknown) => {
    const record = readRecord(reply)
    const result = readRecord(record?.result)
    if (!fromMainWindow(event) || !pending || record?.requestId !== pending.requestId || !result) {
      return
    }
    const waiting = pending
    if (result.started === true && isOneOf(PLUGIN_SCREEN_SHARE_TARGETS, result.target)) {
      active = { pluginKey: waiting.pluginKey, shareId: waiting.shareId, target: result.target }
      settlePending({ started: true, target: result.target })
      options.emitToPlugin(waiting.pluginKey, 'screen.share.state', {
        shareId: waiting.shareId,
        state: 'live',
        target: result.target
      })
      return
    }
    settlePending({
      started: false,
      reason: isOneOf(PLUGIN_SCREEN_SHARE_START_REFUSALS, result.reason)
        ? result.reason
        : 'capture_failed'
    })
  })
  ipcMain.removeHandler(SCREEN_SHARE_PLUGIN_ENDED_CHANNEL)
  ipcMain.handle(SCREEN_SHARE_PLUGIN_ENDED_CHANNEL, (event, ended: unknown) => {
    const record = readRecord(ended)
    if (fromMainWindow(event) && active && record?.shareId === active.shareId) {
      endActive(
        isOneOf(PLUGIN_SCREEN_SHARE_END_REASONS, record.reason) ? record.reason : 'transport_ended'
      )
    }
  })
  ipcMain.removeHandler(SCREEN_SHARE_PLUGIN_STATE_CHANNEL)
  ipcMain.handle(SCREEN_SHARE_PLUGIN_STATE_CHANNEL, (event, change: unknown) => {
    const record = readRecord(change)
    if (
      fromMainWindow(event) &&
      active &&
      record?.shareId === active.shareId &&
      (record.state === 'live' || record.state === 'reconnecting')
    ) {
      options.emitToPlugin(active.pluginKey, 'screen.share.state', {
        shareId: active.shareId,
        state: record.state,
        target: active.target
      })
    }
  })

  installScreenShareLoopbackRelay({
    enabled: options.relayLoopbackSignals,
    fromMainWindow,
    mainContents
  })

  const endViewer = (viewerSession: ActiveViewer, reason: PluginScreenShareEndReason): void => {
    if (viewerSession.ended) {
      return
    }
    viewerSession.ended = true
    options.emitToPlugin(viewerSession.pluginKey, 'screen.view.ended', {
      shareId: viewerSession.shareId,
      reason
    })
  }

  broker = {
    isSupported: () => ({
      supported: mainContents() !== null,
      targets: [...PLUGIN_SCREEN_SHARE_TARGETS],
      transport: transportAvailable
    }),
    start: (input, signal) => {
      const contents = mainContents()
      if (!contents) {
        return Promise.resolve({ started: false, reason: 'unsupported' })
      }
      if (!transportAvailable) {
        return Promise.resolve({ started: false, reason: 'transport_unavailable' })
      }
      if (pending || active) {
        return Promise.resolve({ started: false, reason: 'busy' })
      }
      const requestId = randomUUID()
      return new Promise((resolve) => {
        const onAbort = (): void => {
          if (pending?.requestId === requestId) {
            contents.send(SCREEN_SHARE_PLUGIN_STOP_CHANNEL, { shareId: input.shareId, requestId })
            settlePending({ started: false, reason: 'cancelled' })
          }
        }
        pending = {
          requestId,
          pluginKey: input.pluginKey,
          shareId: input.shareId,
          settle: (result) => {
            signal?.removeEventListener('abort', onAbort)
            resolve(result)
          }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        contents.send(SCREEN_SHARE_PLUGIN_START_REQUEST_CHANNEL, {
          requestId,
          shareId: input.shareId,
          pluginName: input.pluginName,
          title: input.title,
          media: input.media
        })
      })
    },
    stop: (pluginKey, shareId) => {
      const contents = mainContents()
      if (pending && pending.pluginKey === pluginKey && pending.shareId === shareId) {
        contents?.send(SCREEN_SHARE_PLUGIN_STOP_CHANNEL, { shareId, requestId: pending.requestId })
        settlePending({ started: false, reason: 'cancelled' })
        return true
      }
      if (!active || active.pluginKey !== pluginKey || active.shareId !== shareId) {
        return false
      }
      if (!contents) {
        endActive('window_closed')
        return true
      }
      // The window ends the capture and reports `stopped_by_plugin` back.
      contents.send(SCREEN_SHARE_PLUGIN_STOP_CHANNEL, { shareId })
      return true
    },
    view: (input) => {
      if (!mainContents()) {
        return { opened: false, reason: 'unsupported' }
      }
      if (!transportAvailable) {
        return { opened: false, reason: 'transport_unavailable' }
      }
      const viewerSession: ActiveViewer = {
        pluginKey: input.pluginKey,
        shareId: input.shareId,
        ended: false
      }
      const session: ScreenShareViewerSession = {
        shareId: input.shareId,
        title: input.title,
        sharerName: input.sharerName,
        pluginName: input.pluginName,
        media: input.media
      }
      openScreenShareViewer(session, {
        onState: (state) => {
          if (state === 'ended') {
            endViewer(viewerSession, 'transport_ended')
          }
        },
        onClosed: (reason) =>
          endViewer(viewerSession, reason === 'replaced' ? 'replaced' : 'stopped_by_user')
      })
      return { opened: true }
    }
  }
}
