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
  PluginScreenShareTarget
} from '../../../shared/screen-share/plugin-screen-share-protocol'
import {
  SCREEN_SHARE_PLUGIN_ENDED_CHANNEL,
  SCREEN_SHARE_PLUGIN_MEDIA_CHANNEL,
  SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL,
  SCREEN_SHARE_PLUGIN_START_REQUEST_CHANNEL,
  SCREEN_SHARE_PLUGIN_STATE_CHANNEL,
  SCREEN_SHARE_PLUGIN_STOP_CHANNEL,
  SCREEN_SHARE_TRANSPORT_CHANNEL
} from '../../../shared/screen-share/screen-share-ipc-channels'
import { isTrustedUIRenderer } from '../../ipc/ui'
import { onScreenShareCaptureActivity } from '../../window/screen-share-capture-grant'
import { createPluginScreenShareViewers } from './plugin-screen-share-viewers'
import { createPluginScreenShareMediaRequests } from './plugin-screen-share-media-requests'
import { isOneOf, readRecord } from './screen-share-ipc-payloads'
import { installScreenShareLoopbackRelay } from './screen-share-loopback-relay'
import { setPluginScreenShareBroker } from './plugin-screen-share-broker-registry'

type PendingStart = {
  requestId: string
  pluginKey: string
  shareId: string
  settle: (result: PluginScreenShareStartResult) => void
}
type ActiveShare = { pluginKey: string; shareId: string; target: PluginScreenShareTarget }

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
  /** Enabled, consented and its worker not crashed. */
  isPluginLive: (pluginKey: string) => Promise<boolean>
  onPluginsChanged: (listener: () => void) => () => void
  /** Packaged builds: every capture belongs to a plugin's share (dev builds also capture from Dev Tools). */
  requireOwnedCapture: boolean
}): void {
  let transportAvailable = false
  let pending: PendingStart | null = null
  let active: ActiveShare | null = null
  const watched = new WeakSet<WebContents>()
  // Requests already answered, so a late `started` reply can be stopped instead of left running.
  const settledShareIds = new Map<string, string>()
  const media = createPluginScreenShareMediaRequests(options.emitToPlugin)
  const viewers = createPluginScreenShareViewers(options.emitToPlugin, media)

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
      media.cancel(ended.shareId, 'publisher')
      options.emitToPlugin(ended.pluginKey, 'screen.share.ended', {
        shareId: ended.shareId,
        reason
      })
    }
  }
  const settlePending = (result: PluginScreenShareStartResult): void => {
    const waiting = pending
    pending = null
    if (waiting) {
      settledShareIds.set(waiting.requestId, waiting.shareId)
      if (settledShareIds.size > 16) {
        settledShareIds.delete(settledShareIds.keys().next().value ?? '')
      }
      waiting.settle(result)
    }
  }
  /** With a request id the window closes that picker and drops that start; `*` ends any capture. */
  const sendStop = (stop: { shareId: string; requestId?: string }): void => {
    mainContents()?.send(SCREEN_SHARE_PLUGIN_STOP_CHANNEL, stop)
  }
  const cancelPending = (): void => {
    if (pending) {
      media.cancel(pending.shareId, 'publisher')
      sendStop({ shareId: pending.shareId, requestId: pending.requestId })
      settlePending({ started: false, reason: 'cancelled' })
    }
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
    if (!fromMainWindow(event) || !result || typeof record?.requestId !== 'string') {
      return
    }
    if (pending?.requestId !== record.requestId) {
      // Cancelled, timed out or its plugin went away meanwhile: nothing may keep sharing.
      const shareId = settledShareIds.get(record.requestId)
      if (result.started === true && shareId) {
        sendStop({ shareId })
      }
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
      typeof record?.shareId === 'string' &&
      record.shareId !== active?.shareId
    ) {
      sendStop({ shareId: record.shareId })
      return
    }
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

  ipcMain.removeHandler(SCREEN_SHARE_PLUGIN_MEDIA_CHANNEL)
  // The publisher's token goes to the main window, and only for a share it is starting or running.
  ipcMain.handle(SCREEN_SHARE_PLUGIN_MEDIA_CHANNEL, (event, request: unknown) => {
    const shareId = readRecord(request)?.shareId
    const owner =
      pending?.shareId === shareId ? pending : active?.shareId === shareId ? active : null
    if (!fromMainWindow(event) || !owner) {
      throw new Error('No share is waiting for media.')
    }
    return media.ask({ pluginKey: owner.pluginKey, shareId: owner.shareId, role: 'publisher' })
  })

  installScreenShareLoopbackRelay({
    enabled: options.relayLoopbackSignals,
    fromMainWindow,
    mainContents
  })

  // Owners must stay live: a disabled, removed or crashed plugin's share and viewer end.
  const checkOwners = async (): Promise<void> => {
    if (pending && !(await options.isPluginLive(pending.pluginKey))) {
      cancelPending()
    }
    if (active && !(await options.isPluginLive(active.pluginKey))) {
      sendStop({ shareId: active.shareId })
      endActive('plugin_stopped')
    }
    const viewerOwner = viewers.owner()
    if (viewerOwner && !(await options.isPluginLive(viewerOwner))) {
      viewers.closeForStoppedPlugin()
    }
  }
  options.onPluginsChanged(() => void checkOwners())
  onScreenShareCaptureActivity((capturing) => {
    if (capturing && options.requireOwnedCapture && !pending && !active) {
      sendStop({ shareId: '*' })
    }
  })

  setPluginScreenShareBroker({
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
            cancelPending()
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
          title: input.title
        })
      })
    },
    stop: (pluginKey, shareId) => {
      const contents = mainContents()
      if (pending && pending.pluginKey === pluginKey && pending.shareId === shareId) {
        cancelPending()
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
      sendStop({ shareId })
      return true
    },
    view: async (input) => {
      if (!mainContents()) {
        return { opened: false, reason: 'unsupported' }
      }
      if (!transportAvailable) {
        return { opened: false, reason: 'transport_unavailable' }
      }
      const connected = await viewers.open(input.pluginKey, {
        shareId: input.shareId,
        title: input.title,
        sharerName: input.sharerName,
        pluginName: input.pluginName
      })
      return connected ? { opened: true } : { opened: false, reason: 'transport_unavailable' }
    },
    stopView: (pluginKey, shareId) => viewers.stopView(pluginKey, shareId),
    provideMedia: (pluginKey, answer) => media.answer(pluginKey, answer)
  })
}
