import type { IpcRenderer, ContextBridge } from 'electron'
import {
  SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL,
  SCREEN_SHARE_VIEWER_CLOSE_CHANNEL,
  SCREEN_SHARE_VIEWER_MEDIA_CHANNEL,
  SCREEN_SHARE_VIEWER_SESSION_CHANNEL,
  SCREEN_SHARE_VIEWER_STATE_CHANNEL
} from '../shared/screen-share/screen-share-ipc-channels'
import type { ScreenShareViewerBridge } from './screen-share-viewer-bridge-api'

// Raw require keeps the sandboxed preload standalone in the CJS build.
const electron: {
  ipcRenderer: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>
  contextBridge: Pick<ContextBridge, 'exposeInMainWorld'>
} = require('electron')
const { ipcRenderer, contextBridge } = electron

const bridge: ScreenShareViewerBridge = {
  getSession: () => ipcRenderer.invoke(SCREEN_SHARE_VIEWER_SESSION_CHANNEL),
  requestMedia: () => ipcRenderer.invoke(SCREEN_SHARE_VIEWER_MEDIA_CHANNEL),
  reportState: (state) => ipcRenderer.invoke(SCREEN_SHARE_VIEWER_STATE_CHANNEL, state),
  close: () => ipcRenderer.invoke(SCREEN_SHARE_VIEWER_CLOSE_CHANNEL),
  sendLoopbackSignal: (signal) => ipcRenderer.invoke(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, signal),
  onLoopbackSignal: (listener) => {
    const handler = (_event: unknown, signal: Parameters<typeof listener>[0]): void =>
      listener(signal)
    ipcRenderer.on(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, handler)
    return () => {
      ipcRenderer.removeListener(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, handler)
    }
  }
}

contextBridge.exposeInMainWorld('screenShareViewer', bridge)
