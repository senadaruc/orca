import type {
  PluginScreenShareEndReason,
  PluginScreenShareStartRequest,
  PluginScreenShareStartResult
} from '../../../../shared/screen-share/plugin-screen-share-protocol'
import type {
  ScreenShareCapture,
  ScreenShareEndReason,
  ScreenShareTarget
} from '../../../../shared/screen-share/screen-share-capture-types'
import type { ScreenShareTargetName } from './screen-share-pane-targets'
import {
  ScreenShareCancelledError,
  startScreenShare,
  useScreenShareSessionStore
} from './screen-share-session'
import {
  getScreenShareTransport,
  isScreenShareTransportAvailable
} from './screen-share-transport-registry'

export class ScreenSharePublishError extends Error {}

type PluginShare = {
  shareId: string
  /** Set before Orca ends the capture for a reason the capture itself cannot know. */
  endReason: PluginScreenShareEndReason | null
}

// Open plugin requests; media is asked for only once the person picked, see `publish` below.
const pendingRequests = new Map<string, PluginScreenShareStartRequest>()
// Captures started for a request still connecting, so a cancel ends them at once.
const connectingCaptures = new Map<string, ScreenShareCapture>()
let activeShare: PluginShare | null = null

function captureEndReason(reason: ScreenShareEndReason): PluginScreenShareEndReason {
  switch (reason) {
    case 'stopped':
      return 'stopped_by_user'
    case 'pane-closed':
    case 'pane-changed':
      return 'pane_closed'
    case 'replaced':
      return 'replaced'
    case 'source-ended':
    case 'window-unloading':
      return 'window_closed'
  }
}

function reply(requestId: string, result: PluginScreenShareStartResult): void {
  if (pendingRequests.delete(requestId)) {
    void window.api.screenShare?.replyPluginStart({ requestId, result })
  }
}

/** The person closed the picker on a plugin's request. */
export function cancelPluginScreenShareRequest(requestId: string): void {
  reply(requestId, { started: false, reason: 'cancelled' })
}

/**
 * Runs once the person picked a target for a plugin: captures, publishes through the installed
 * transport, and answers the plugin. Throws when the capture does not start (the picker shows why
 * and the plugin is not answered yet); a publish failure answers `publish_failed`.
 */
export async function startPluginScreenShare(
  requestId: string,
  target: ScreenShareTarget,
  name: ScreenShareTargetName
): Promise<void> {
  const request = pendingRequests.get(requestId)
  const api = window.api.screenShare
  if (!request || !api) {
    return
  }
  // Main may cancel at any await below (plugin stop, worker gone); cancellation always wins.
  const cancelled = (): boolean => !pendingRequests.has(requestId)
  const capture = await startScreenShare(
    target,
    name,
    { pluginName: request.pluginName, title: request.title },
    cancelled
  ).catch((error: unknown) => {
    if (error instanceof ScreenShareCancelledError) {
      return null
    }
    throw error
  })
  if (!capture) {
    return
  }
  connectingCaptures.set(requestId, capture)
  try {
    await publishPluginScreenShare(requestId, request, target, capture)
  } finally {
    connectingCaptures.delete(requestId)
  }
}

async function publishPluginScreenShare(
  requestId: string,
  request: PluginScreenShareStartRequest,
  target: ScreenShareTarget,
  capture: ScreenShareCapture
): Promise<void> {
  const api = window.api.screenShare
  if (!api) {
    capture.stop()
    return
  }
  const cancelled = (): boolean => !pendingRequests.has(requestId)
  const share: PluginShare = { shareId: request.shareId, endReason: null }
  const pluginTarget = target.target
  let publication: { stop: () => void } | null = null
  let ended = false
  capture.onEnded((reason) => {
    ended = true
    publication?.stop()
    if (activeShare !== share) {
      return
    }
    activeShare = null
    void api.reportPluginEnded({
      shareId: share.shareId,
      reason: share.endReason ?? captureEndReason(reason)
    })
  })
  try {
    publication = await getScreenShareTransport().publish({
      // Asked for now, not at request time: media server tokens are short-lived.
      getMedia: () => api.requestPluginMedia(request.shareId),
      track: capture.track,
      onEnded: () => {
        share.endReason ??= 'transport_ended'
        capture.stop()
      },
      onStateChange: (state) =>
        void api.reportPluginState({ shareId: share.shareId, state, target: pluginTarget })
    })
  } catch {
    capture.stop()
    if (cancelled()) {
      return
    }
    reply(requestId, { started: false, reason: 'publish_failed' })
    throw new ScreenSharePublishError('The share could not reach its destination.')
  }
  if (cancelled()) {
    publication.stop()
    capture.stop()
    return
  }
  if (ended) {
    // The capture stopped while connecting (pill, pane closed): nothing went out.
    publication.stop()
    reply(requestId, { started: false, reason: 'capture_failed' })
    return
  }
  activeShare = share
  reply(requestId, { started: true, target: pluginTarget })
}

/** Main window only: answers plugins' share requests with Orca's own picker. */
export function installPluginScreenShareRequests(): () => void {
  const api = window.api.screenShare
  if (!api) {
    return () => {}
  }
  void api.reportTransport(isScreenShareTransportAvailable())
  const offStart = api.onPluginStartRequest((request) => {
    const session = useScreenShareSessionStore.getState()
    // One share and one picker at a time.
    if (session.pickerOpen || session.capture || pendingRequests.size > 0) {
      void api.replyPluginStart({
        requestId: request.requestId,
        result: { started: false, reason: 'busy' }
      })
      return
    }
    pendingRequests.set(request.requestId, request)
    useScreenShareSessionStore.setState({
      pickerOpen: true,
      pluginRequest: {
        requestId: request.requestId,
        shareId: request.shareId,
        pluginName: request.pluginName,
        title: request.title
      }
    })
  })
  const offStop = api.onPluginStop(({ shareId, requestId }) => {
    if (requestId) {
      // Main already answered the plugin; the picker and any capture for it go.
      pendingRequests.delete(requestId)
      connectingCaptures.get(requestId)?.stop()
      if (useScreenShareSessionStore.getState().pluginRequest?.requestId === requestId) {
        useScreenShareSessionStore.setState({ pickerOpen: false, pluginRequest: null })
      }
      return
    }
    const share = activeShare
    const capture = useScreenShareSessionStore.getState().capture
    // `*`: main saw a capture no live share owns.
    if (capture && (shareId === '*' || share?.shareId === shareId)) {
      if (share) {
        share.endReason = 'stopped_by_plugin'
      }
      capture.stop()
    }
  })
  return () => {
    offStart()
    offStop()
  }
}
