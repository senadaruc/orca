// @protected-copy: the screen share viewer's states and labels around plugin-provided names.
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { createLoopbackScreenShareTransport } from '@/lib/screen-share/loopback-screen-share-transport'
import {
  getScreenShareTransport,
  isScreenShareTransportAvailable,
  registerScreenShareTransport
} from '@/lib/screen-share/screen-share-transport-registry'
import type {
  ScreenShareViewerSession,
  ScreenShareViewerState
} from '../../../../../shared/screen-share/plugin-screen-share-protocol'
import { ScreenShareAttributedText } from '../ScreenShareTargetNameLabel'

function stateLabel(state: ScreenShareViewerState): string {
  switch (state) {
    case 'connecting':
      return translate('screenShare.viewer.connecting', 'Connecting…')
    case 'live':
      return translate('screenShare.viewer.live', 'Live')
    case 'reconnecting':
      return translate('screenShare.viewer.reconnecting', 'Reconnecting…')
    case 'ended':
      return translate('screenShare.viewer.ended', 'The share has ended.')
  }
}

function useViewerConnection(): {
  session: ScreenShareViewerSession | null
  state: ScreenShareViewerState
  track: MediaStreamTrack | null
} {
  const [session, setSession] = useState<ScreenShareViewerSession | null>(null)
  const [state, setState] = useState<ScreenShareViewerState>('connecting')
  const [track, setTrack] = useState<MediaStreamTrack | null>(null)

  useEffect(() => {
    const bridge = window.screenShareViewer
    if (!bridge) {
      setState('ended')
      return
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
    let disposed = false
    let subscription: { stop: () => void } | null = null
    const report = (next: ScreenShareViewerState): void => {
      if (!disposed) {
        setState(next)
        void bridge.reportState(next)
      }
    }
    void bridge.getSession().then(async (next) => {
      if (disposed || !next || !isScreenShareTransportAvailable()) {
        report('ended')
        return
      }
      setSession(next)
      try {
        const started = await getScreenShareTransport().subscribe({
          url: next.media.url,
          token: next.media.token,
          onTrack: (incoming) => {
            setTrack(incoming)
            report('live')
          },
          onEnded: () => report('ended'),
          onStateChange: (change) => report(change)
        })
        if (disposed) {
          started.stop()
          return
        }
        subscription = started
      } catch {
        report('ended')
      }
    })
    return () => {
      disposed = true
      subscription?.stop()
    }
  }, [])

  return { session, state, track }
}

/** Fits the remote screen into the window, letterboxed, under the share's attributed names. */
export function ScreenShareViewer(): React.JSX.Element {
  const { session, state, track } = useViewerConnection()
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    video.srcObject = track && state !== 'ended' ? new MediaStream([track]) : null
    if (video.srcObject) {
      void video.play().catch(() => {})
    }
  }, [track, state])

  return (
    <div
      className="flex h-screen flex-col bg-background text-foreground"
      data-screen-share-viewer-state={state}
    >
      <header className="flex min-h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-xs">
        {session ? (
          <>
            <ScreenShareAttributedText text={session.title} />
            {session.sharerName ? (
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                {translate('screenShare.viewer.sharedBy', 'Shared by')}
                <ScreenShareAttributedText text={session.sharerName} />
              </span>
            ) : null}
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              {translate('screenShare.viewer.via', 'via')}
              <ScreenShareAttributedText text={session.pluginName} />
            </span>
          </>
        ) : null}
        <span className="ml-auto shrink-0 text-muted-foreground" role="status">
          {stateLabel(state)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => void window.screenShareViewer?.close()}
        >
          {translate('screenShare.viewer.close', 'Close')}
        </Button>
      </header>
      <div className="relative min-h-0 flex-1 bg-black">
        <video
          ref={videoRef}
          muted
          playsInline
          data-screen-share-viewer-video=""
          className="absolute inset-0 h-full w-full object-contain"
        />
        {state !== 'live' ? (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            {stateLabel(state)}
          </p>
        ) : null}
      </div>
    </div>
  )
}
