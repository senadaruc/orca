import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { translateMain } from '../i18n/main-i18n'
import { showWindowWithoutStealingFocus } from './foreground-activation-policy'
import { installPrivilegedWindowNavigationPolicy } from './privileged-window-navigation'
import { refuseDisplayMediaRequest } from './display-media-refusal'
import {
  SCREEN_SHARE_VIEWER_CLOSE_CHANNEL,
  SCREEN_SHARE_VIEWER_SESSION_CHANNEL,
  SCREEN_SHARE_VIEWER_STATE_CHANNEL
} from '../../shared/screen-share/screen-share-ipc-channels'
import type {
  ScreenShareViewerSession,
  ScreenShareViewerState
} from '../../shared/screen-share/plugin-screen-share-protocol'

const VIEWER_PARTITION = 'orca-screen-share-viewer'
const VIEWER_STATES: readonly ScreenShareViewerState[] = [
  'connecting',
  'live',
  'reconnecting',
  'ended'
]

type ViewerHandlers = {
  onState: (state: ScreenShareViewerState) => void
  /** The person closed the window, or a newer `view` replaced it. */
  onClosed: (reason: 'closed' | 'replaced') => void
}

type OpenViewer = {
  window: BrowserWindow
  session: ScreenShareViewerSession
  handlers: ViewerHandlers
  closeReason: 'closed' | 'replaced'
  room: string | null
}

let viewer: OpenViewer | null = null
let handlersInstalled = false

export function getScreenShareViewerContents(): WebContents | null {
  return viewer && !viewer.window.isDestroyed() ? viewer.window.webContents : null
}

/** The media URL the open viewer was last given: the dev loopback relay's room. */
export function screenShareViewerRoom(): string | null {
  return getScreenShareViewerContents() ? (viewer?.room ?? null) : null
}

export function setScreenShareViewerRoom(contents: WebContents, room: string): void {
  if (viewer && getScreenShareViewerContents() === contents) {
    viewer.room = room
  }
}

/** The open viewer's own top frame, for its IPC. */
export function isScreenShareViewerSender(event: IpcMainInvokeEvent): boolean {
  return viewerSender(event) !== null
}

function viewerSender(event: IpcMainInvokeEvent): OpenViewer | null {
  const contents = getScreenShareViewerContents()
  return contents && event.sender === contents && event.senderFrame === contents.mainFrame
    ? viewer
    : null
}

function installViewerIpc(): void {
  if (handlersInstalled) {
    return
  }
  handlersInstalled = true
  // The session, token included, goes only to the viewer window's own top frame.
  ipcMain.handle(
    SCREEN_SHARE_VIEWER_SESSION_CHANNEL,
    (event) => viewerSender(event)?.session ?? null
  )
  ipcMain.handle(SCREEN_SHARE_VIEWER_STATE_CHANNEL, (event, state: unknown) => {
    const open = viewerSender(event)
    const known = VIEWER_STATES.find((candidate) => candidate === state)
    if (open && known) {
      open.handlers.onState(known)
    }
  })
  ipcMain.handle(SCREEN_SHARE_VIEWER_CLOSE_CHANNEL, (event) => {
    viewerSender(event)?.window.close()
  })
}

function loadViewer(window: BrowserWindow): void {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/screen-share-viewer.html`)
  } else {
    void window.loadFile(join(__dirname, '../renderer/screen-share-viewer.html'))
  }
}

/** Replaces any open viewer: one viewer window at a time. */
export function openScreenShareViewer(
  session: ScreenShareViewerSession,
  handlers: ViewerHandlers
): void {
  installViewerIpc()
  closeScreenShareViewer('replaced')
  const window = new BrowserWindow({
    width: 960,
    height: 600,
    minWidth: 360,
    minHeight: 240,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0a0a0a',
    title: translateMain('native.dialog.screenShareViewerTitle', 'Orca Screen Share'),
    webPreferences: {
      // A preload exposing only the viewer's own session, state and close; never the app API.
      preload: join(__dirname, 'screen-share-viewer-preload.js'),
      sandbox: true,
      contextIsolation: true,
      partition: VIEWER_PARTITION,
      webviewTag: false
    }
  })
  installPrivilegedWindowNavigationPolicy(window.webContents)
  const sess = window.webContents.session
  // Its own partition: nothing here may ask for camera, microphone, screen or devices.
  sess.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  sess.setPermissionCheckHandler(() => false)
  sess.setDevicePermissionHandler(() => false)
  sess.setDisplayMediaRequestHandler((_request, callback) => refuseDisplayMediaRequest(callback))
  window.on('page-title-updated', (event) => event.preventDefault())
  window.once('ready-to-show', () => showWindowWithoutStealingFocus(window))

  const open: OpenViewer = { window, session, handlers, closeReason: 'closed', room: null }
  viewer = open
  window.on('closed', () => {
    if (viewer === open) {
      viewer = null
    }
    open.handlers.onClosed(open.closeReason)
  })
  loadViewer(window)
}

export function closeScreenShareViewer(reason: 'closed' | 'replaced'): void {
  const open = viewer
  if (open && !open.window.isDestroyed()) {
    open.closeReason = reason
    open.window.close()
  }
}
