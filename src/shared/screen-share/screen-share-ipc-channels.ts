export const SCREEN_SHARE_REGISTER_INTENT_CHANNEL = 'screenShare:registerCaptureIntent'
export const SCREEN_SHARE_CAPTURE_ENDED_CHANNEL = 'screenShare:captureEnded'
/** Main window: whether a media transport is installed there. */
export const SCREEN_SHARE_TRANSPORT_CHANNEL = 'screenShare:transport'
export const SCREEN_SHARE_PLUGIN_START_REQUEST_CHANNEL = 'screenShare:pluginStartRequest'
export const SCREEN_SHARE_PLUGIN_START_REPLY_CHANNEL = 'screenShare:pluginStartReply'
/** Main asks the window to end a plugin's share, or to close its picker. */
export const SCREEN_SHARE_PLUGIN_STOP_CHANNEL = 'screenShare:pluginStop'
export const SCREEN_SHARE_PLUGIN_ENDED_CHANNEL = 'screenShare:pluginEnded'
export const SCREEN_SHARE_PLUGIN_STATE_CHANNEL = 'screenShare:pluginState'
/** Dev loopback transport signalling, relayed by main; absent from packaged builds. */
export const SCREEN_SHARE_LOOPBACK_SIGNAL_CHANNEL = 'screenShare:loopbackSignal'
export const SCREEN_SHARE_VIEWER_SESSION_CHANNEL = 'screenShareViewer:session'
export const SCREEN_SHARE_VIEWER_STATE_CHANNEL = 'screenShareViewer:state'
export const SCREEN_SHARE_VIEWER_CLOSE_CHANNEL = 'screenShareViewer:close'
/** Main window or viewer: asks the owning plugin for media (URL and a fresh token). */
export const SCREEN_SHARE_PLUGIN_MEDIA_CHANNEL = 'screenShare:pluginMedia'
export const SCREEN_SHARE_VIEWER_MEDIA_CHANNEL = 'screenShareViewer:media'
