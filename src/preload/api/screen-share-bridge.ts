import { ipcRenderer } from 'electron'
import {
  SCREEN_SHARE_CAPTURE_ENDED_CHANNEL,
  SCREEN_SHARE_REGISTER_INTENT_CHANNEL
} from '../../shared/screen-share/screen-share-ipc-channels'
import type { ScreenShareApi } from './screen-share-api'

export const screenShareApi = {
  registerCaptureIntent: (): Promise<boolean> =>
    ipcRenderer.invoke(SCREEN_SHARE_REGISTER_INTENT_CHANNEL),
  reportCaptureEnded: (): Promise<void> => ipcRenderer.invoke(SCREEN_SHARE_CAPTURE_ENDED_CHANNEL)
} satisfies ScreenShareApi
