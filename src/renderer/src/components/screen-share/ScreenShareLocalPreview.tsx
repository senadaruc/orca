import { useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { registerScreenShareSink } from '@/lib/screen-share/screen-share-session'
import type { ScreenShareCapture } from '../../../../shared/screen-share/screen-share-capture-types'

type FrameStats = { width: number; height: number; fps: number }

const STATS_INTERVAL_MS = 1_000

/** Dev-only sink: shows the local track so the capture pipeline can be checked without a network. */
export function ScreenShareLocalPreview(): React.JSX.Element | null {
  const [capture, setCapture] = useState<ScreenShareCapture | null>(null)
  const [stats, setStats] = useState<FrameStats | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(
    () =>
      registerScreenShareSink({
        attach: (next) => {
          setCapture(next)
          return () => setCapture((current) => (current === next ? null : current))
        }
      }),
    []
  )

  useEffect(() => {
    const video = videoRef.current
    if (!capture || !video) {
      setStats(null)
      return
    }
    video.srcObject = new MediaStream([capture.track])
    void video.play().catch(() => {})
    let frames = 0
    let handle = 0
    const countFrame = (): void => {
      frames += 1
      handle = video.requestVideoFrameCallback(countFrame)
    }
    handle = video.requestVideoFrameCallback(countFrame)
    const timer = setInterval(() => {
      setStats({ width: video.videoWidth, height: video.videoHeight, fps: frames })
      frames = 0
    }, STATS_INTERVAL_MS)
    return () => {
      clearInterval(timer)
      video.cancelVideoFrameCallback(handle)
      video.pause()
      video.srcObject = null
    }
  }, [capture])

  if (!capture) {
    return null
  }
  return (
    <div
      data-screen-share-local-preview=""
      className="fixed right-4 bottom-10 z-40 w-72 overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-floating"
    >
      <video
        ref={videoRef}
        muted
        playsInline
        className="block aspect-video w-full bg-black object-contain"
      />
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-2xs text-muted-foreground">
        <span>{translate('screenShare.preview.title', 'Local preview (dev)')}</span>
        <span className="font-mono" data-screen-share-preview-stats="">
          {stats
            ? translate('screenShare.preview.stats', '{{width}}×{{height}} · {{fps}} fps', stats)
            : '…'}
        </span>
      </div>
    </div>
  )
}
