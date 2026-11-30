import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL } from '../../../shared/screen-share/screen-share-ipc-channels'
import {
  getScreenShareViewerContents,
  screenShareViewerRoom
} from '../../window/screen-share-viewer-window'

// Room for one JPEG frame of the loopback test transport.
const LOOPBACK_SIGNAL_MAX_BYTES = 4 * 1024 * 1024

function signalSize(payload: unknown): number {
  if (typeof payload === 'object' && payload !== null && 'data' in payload) {
    const data = payload.data
    return data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data.byteLength : Infinity
  }
  return JSON.stringify(payload ?? null).length
}

/**
 * Dev builds only: the loopback test transport's publisher (main window) and viewer window signal
 * each other through main, within one room (the media URL). Packaged builds register nothing.
 */
export function installScreenShareLoopbackRelay(options: {
  enabled: boolean
  fromMainWindow: (event: IpcMainInvokeEvent) => boolean
  mainContents: () => WebContents | null
}): void {
  ipcMain.removeHandler(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL)
  if (!options.enabled) {
    return
  }
  ipcMain.handle(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, (event, signal: unknown) => {
    if (typeof signal !== 'object' || signal === null || !('room' in signal)) {
      return
    }
    const room = signal.room
    const payload = 'payload' in signal ? signal.payload : null
    if (typeof room !== 'string' || signalSize(payload) > LOOPBACK_SIGNAL_MAX_BYTES) {
      return
    }
    const viewerContents = getScreenShareViewerContents()
    if (!viewerContents || screenShareViewerRoom() !== room) {
      return
    }
    if (options.fromMainWindow(event)) {
      viewerContents.send(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, { room, payload })
    } else if (event.sender === viewerContents && event.senderFrame === viewerContents.mainFrame) {
      options.mainContents()?.send(SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL, { room, payload })
    }
  })
}
