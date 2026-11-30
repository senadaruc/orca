import { ipcRenderer } from 'electron'
import {
  SCREEN_SHARE_CAPTURE_ENDED_CHANNEL,
  SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL,
  SCREEN_SHARE_PLUGIN_ENDED_CHANNEL,
  SCREEN_SHARE_PLUGIN_MEDIA_CHANNEL,
  SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL,
  SCREEN_SHARE_PLUGIN_START_REQUEST_CHANNEL,
  SCREEN_SHARE_PLUGIN_STATE_CHANNEL,
  SCREEN_SHARE_PLUGIN_STOP_CHANNEL,
  SCREEN_SHARE_REGISTER_INTENT_CHANNEL,
  SCREEN_SHARE_TRANSPORT_CHANNEL
} from '../../shared/screen-share/screen-share-ipc-channels'
import type { ScreenShareApi } from './screen-share-api'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

export const screenShareApi = {
  registerCaptureIntent: () => ipcRenderer.invoke(SCREEN_SHARE_REGISTER_INTENT_CHANNEL),
  reportCaptureEnded: () => ipcRenderer.invoke(SCREEN_SHARE_CAPTURE_ENDED_CHANNEL),
  reportTransport: (available) => ipcRenderer.invoke(SCREEN_SHARE_TRANSPORT_CHANNEL, available),
  onPluginStartRequest: (listener) =>
    subscribe(SCREEN_SHARE_PLUGIN_START_REQUEST_CHANNEL, listener),
  replyPluginStart: (reply) => ipcRenderer.invoke(SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL, reply),
  requestPluginMedia: (shareId) =>
    ipcRenderer.invoke(SCREEN_SHARE_PLUGIN_MEDIA_CHANNEL, { shareId }),
  onPluginStop: (listener) => subscribe(SCREEN_SHARE_PLUGIN_STOP_CHANNEL, listener),
  reportPluginEnded: (ended) => ipcRenderer.invoke(SCREEN_SHARE_PLUGIN_ENDED_CHANNEL, ended),
  reportPluginState: (change) => ipcRenderer.invoke(SCREEN_SHARE_PLUGIN_STATE_CHANNEL, change),
  sendLoopbackSignal: (signal) => ipcRenderer.invoke(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, signal),
  onLoopbackSignal: (listener) => subscribe(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, listener)
} satisfies ScreenShareApi
