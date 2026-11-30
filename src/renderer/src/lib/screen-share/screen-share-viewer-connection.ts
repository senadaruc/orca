import type {
  ScreenShareViewerSession,
  ScreenShareViewerState
} from '../../../../shared/screen-share/plugin-screen-share-protocol'
import { createLoopbackScreenShareTransport } from './loopback-screen-share-transport'
import {
  getScreenShareTransport,
  isScreenShareTransportAvailable,
  registerScreenShareTransport
} from './screen-share-transport-registry'

type ViewerHandlers = {
  onSession: (session: ScreenShareViewerSession) => void
  onState: (state: ScreenShareViewerState) => void
  onTrack: (track: MediaStreamTrack) => void
}

/** Viewer window only: fetches its session and subscribes; the returned function disconnects. */
export function connectScreenShareViewer(handlers: ViewerHandlers): () => void {
  const bridge = window.screenShareViewer
  if (!bridge) {
    handlers.onState('ended')
    return () => {}
  }
  // No media server transport ships yet; dev builds view the same-machine loopback.
  if (import.meta.env.DEV) {
    registerScreenShareTransport(
      createLoopbackScreenShareTransport({
        send: bridge.sendLoopbackSignal,
        onSignal: bridge.onLoopbackSignal
      })
    )
  }
  let disconnected = false
  let subscription: { stop: () => void } | null = null
  const report = (state: ScreenShareViewerState): void => {
    if (!disconnected) {
      handlers.onState(state)
      void bridge.reportState(state)
    }
  }
  const connect = async (): Promise<void> => {
    const session = await bridge.getSession()
    if (disconnected || !session || !isScreenShareTransportAvailable()) {
      report('ended')
      return
    }
    handlers.onSession(session)
    const started = await getScreenShareTransport().subscribe({
      url: session.media.url,
      token: session.media.token,
      onTrack: (track) => {
        handlers.onTrack(track)
        report('live')
      },
      onEnded: () => report('ended'),
      onStateChange: report
    })
    if (disconnected) {
      started.stop()
    } else {
      subscription = started
    }
  }
  void connect().catch(() => report('ended'))
  return () => {
    disconnected = true
    subscription?.stop()
  }
}
