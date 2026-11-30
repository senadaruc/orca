import type {
  ScreenShareViewerSession,
  ScreenShareViewerState
} from '../../../../shared/screen-share/plugin-screen-share-protocol'
import {
  getScreenShareTransport,
  isScreenShareTransportAvailable
} from './screen-share-transport-registry'
import { installScreenShareTransport } from './screen-share-transport-routing'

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
  installScreenShareTransport({
    send: bridge.sendLoopbackSignal,
    onSignal: bridge.onLoopbackSignal
  })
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
      getMedia: bridge.requestMedia,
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
