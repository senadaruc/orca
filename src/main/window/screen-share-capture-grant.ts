import {
  ipcMain,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type MediaAccessPermissionRequest,
  type WebContents,
  type WebFrameMain
} from 'electron'
import {
  SCREEN_SHARE_CAPTURE_ENDED_CHANNEL,
  SCREEN_SHARE_REGISTER_INTENT_CHANNEL
} from '../../shared/screen-share/screen-share-ipc-channels'
import { requestedMediaTypes } from '../browser/site-settings/browser-media-access'
import { isTrustedUIRenderer } from '../ipc/ui'
import { refuseDisplayMediaRequest } from './display-media-refusal'
import { rendererPublicationThrottle } from './renderer-publication-throttle'

// Why a few seconds: the UI calls getDisplayMedia right after registering; a stale intent never grants.
export const SCREEN_SHARE_INTENT_TTL_MS = 5_000

type FrameIdentity = { frameTreeNodeId: number; processId: number; routingId: number }

type CaptureIntent = FrameIdentity & { expiresAt: number; consumed: boolean }

const captureActivityListeners = new Set<(active: boolean) => void>()

function notifyCaptureActivity(active: boolean): void {
  for (const listener of captureActivityListeners) {
    listener(active)
  }
}

/** Fires when a granted capture starts and when the renderer reports it ended. */
export function onScreenShareCaptureActivity(listener: (active: boolean) => void): () => void {
  captureActivityListeners.add(listener)
  return () => captureActivityListeners.delete(listener)
}

export type ScreenShareCaptureGrant = {
  /** Display capture asks for `media` with no media types; allow it only under a live intent. */
  allowsMediaPermission: (
    webContents: WebContents | null,
    details: MediaAccessPermissionRequest | undefined
  ) => boolean
}

export function isDisplayCapturePermissionRequest(
  details: MediaAccessPermissionRequest | undefined
): boolean {
  return requestedMediaTypes(details).size === 0
}

function frameIdentity(frame: WebFrameMain | null | undefined): FrameIdentity | null {
  try {
    if (!frame || frame.isDestroyed() || frame.parent !== null) {
      return null
    }
    return {
      frameTreeNodeId: frame.frameTreeNodeId,
      processId: frame.processId,
      routingId: frame.routingId
    }
  } catch {
    // A detached frame throws on access.
    return null
  }
}

function sameFrame(a: FrameIdentity, b: FrameIdentity): boolean {
  return (
    a.frameTreeNodeId === b.frameTreeNodeId &&
    a.processId === b.processId &&
    a.routingId === b.routingId
  )
}

/**
 * Lets the main window's own top frame capture that window, and nothing else: a display-media
 * request is granted only after the trusted UI registered a one-shot intent moments before, never
 * shows the system picker, never captures audio, and plugin iframes (whose `request.frame` would
 * capture the whole page) are refused because only the top frame matches.
 */
export function installScreenShareCaptureGrant(
  mainWindow: BrowserWindow,
  now: () => number = Date.now
): ScreenShareCaptureGrant {
  const contents = mainWindow.webContents
  let intent: CaptureIntent | null = null
  let releaseThrottle: (() => void) | null = null

  const topFrame = (): FrameIdentity | null =>
    contents.isDestroyed() ? null : frameIdentity(contents.mainFrame)
  const liveIntent = (): CaptureIntent | null => {
    if (intent && intent.expiresAt <= now()) {
      intent = null
    }
    return intent
  }
  const endCapture = (): void => {
    intent = null
    if (releaseThrottle) {
      releaseThrottle()
      releaseThrottle = null
      notifyCaptureActivity(false)
    }
  }
  const isTrustedTopFrameSender = (event: IpcMainInvokeEvent): boolean =>
    !mainWindow.isDestroyed() &&
    event.sender === contents &&
    isTrustedUIRenderer(event.sender) &&
    event.senderFrame === event.sender.mainFrame

  ipcMain.removeHandler(SCREEN_SHARE_REGISTER_INTENT_CHANNEL)
  ipcMain.removeHandler(SCREEN_SHARE_CAPTURE_ENDED_CHANNEL)
  ipcMain.handle(SCREEN_SHARE_REGISTER_INTENT_CHANNEL, (event) => {
    const frame = isTrustedTopFrameSender(event) ? topFrame() : null
    if (!frame) {
      return false
    }
    intent = { ...frame, expiresAt: now() + SCREEN_SHARE_INTENT_TTL_MS, consumed: false }
    return true
  })
  ipcMain.handle(SCREEN_SHARE_CAPTURE_ENDED_CHANNEL, (event) => {
    if (isTrustedTopFrameSender(event)) {
      endCapture()
    }
  })

  contents.session.setDisplayMediaRequestHandler(
    (request, callback) => {
      const pending = liveIntent()
      const requester = frameIdentity(request.frame)
      const top = topFrame()
      const granted =
        pending !== null &&
        !pending.consumed &&
        request.videoRequested &&
        requester !== null &&
        top !== null &&
        sameFrame(requester, top) &&
        sameFrame(requester, pending)
      if (!granted || !request.frame) {
        refuseDisplayMediaRequest(callback)
        return
      }
      pending.consumed = true
      // Why: a throttled hidden window stops producing frames, and so would the capture.
      if (!releaseThrottle) {
        releaseThrottle = rendererPublicationThrottle.acquire(contents)
        notifyCaptureActivity(true)
      }
      callback({ video: request.frame })
    },
    { useSystemPicker: false }
  )

  // A reload or crash ends the renderer's capture without telling main.
  contents.on('did-start-loading', () => {
    if (!contents.isDestroyed() && contents.isLoadingMainFrame()) {
      endCapture()
    }
  })
  contents.on('render-process-gone', endCapture)
  mainWindow.on('closed', endCapture)

  return {
    allowsMediaPermission: (webContents, details) => {
      const pending = liveIntent()
      const top = topFrame()
      return (
        pending !== null &&
        webContents === contents &&
        details?.isMainFrame === true &&
        isDisplayCapturePermissionRequest(details) &&
        top !== null &&
        sameFrame(top, pending)
      )
    }
  }
}
