import { useAppStore } from '@/store'
import type {
  ScreenShareCapture,
  ScreenShareEndReason,
  ScreenShareTarget
} from '../../../../shared/screen-share/screen-share-capture-types'
import {
  resolveScreenSharePaneRegion,
  screenSharePaneExists,
  type ScreenSharePaneRegion
} from './screen-share-pane-targets'

const MAX_FRAME_RATE = 30
// Why: in Electron 43 cropTo/restrictTo (resets too) may never settle, even once applied.
const REGION_SETTLE_TIMEOUT_MS = 1_500
const REGION_VERIFY_TIMEOUT_MS = 2_500
const ASPECT_TOLERANCE = 0.04
const PANE_WATCH_INTERVAL_MS = 500

type ScreenShareCaptureErrorCode = 'unsupported' | 'refused' | 'pane-missing' | 'pane-not-isolated'

export class ScreenShareCaptureError extends Error {
  readonly code: ScreenShareCaptureErrorCode

  constructor(code: ScreenShareCaptureErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

// Not in TS's DOM lib yet; Chromium reads them from the same dictionary.
type ChromiumDisplayMediaOptions = {
  preferCurrentTab: boolean
  selfBrowserSurface: 'include' | 'exclude'
  surfaceSwitching: 'include' | 'exclude'
}
type RegionMode = 'restrict' | 'crop'
type Settled = 'resolved' | 'rejected' | 'timed-out'

// Region Capture and Element Capture (Chromium) are not in TS's DOM lib yet.
declare global {
  type RegionCaptureTarget = { readonly regionCaptureTarget?: never }
  type RegionCaptureTargetFactory = {
    fromElement: (element: Element) => Promise<RegionCaptureTarget>
  }
  // oxlint-disable-next-line typescript/consistent-type-definitions -- only an interface merges into the DOM's MediaStreamTrack.
  interface MediaStreamTrack {
    restrictTo?: (target: RegionCaptureTarget | null) => Promise<void>
    cropTo?: (target: RegionCaptureTarget | null) => Promise<void>
  }
  var RestrictionTarget: RegionCaptureTargetFactory | undefined
  var CropTarget: RegionCaptureTargetFactory | undefined
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function settleWithin(work: () => Promise<unknown>, ms: number): Promise<Settled> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<Settled>((resolve) => {
    timer = setTimeout(() => resolve('timed-out'), ms)
  })
  const outcome = work().then(
    (): Settled => 'resolved',
    (): Settled => 'rejected'
  )
  try {
    return await Promise.race([outcome, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function sizeConstraints(width: number, height: number): MediaTrackConstraints {
  const scale = window.devicePixelRatio || 1
  return {
    width: { max: Math.max(1, Math.round(width * scale)) },
    height: { max: Math.max(1, Math.round(height * scale)) },
    frameRate: { max: MAX_FRAME_RATE }
  }
}

/** Waits until delivered frames have the element's aspect ratio, i.e. the region took effect. */
async function framesMatchAspect(track: MediaStreamTrack, element: HTMLElement): Promise<boolean> {
  const rect = element.getBoundingClientRect()
  const expected = rect.width / rect.height
  const video = document.createElement('video')
  video.muted = true
  video.srcObject = new MediaStream([track])
  void video.play().catch(() => {})
  const deadline = performance.now() + REGION_VERIFY_TIMEOUT_MS
  try {
    while (performance.now() < deadline) {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const actual = video.videoWidth / video.videoHeight
        if (Math.abs(actual - expected) / expected <= ASPECT_TOLERANCE) {
          return true
        }
      }
      await sleep(100)
    }
    return false
  } finally {
    video.pause()
    video.srcObject = null
  }
}

async function applyRegion(
  track: MediaStreamTrack,
  mode: RegionMode,
  element: HTMLElement
): Promise<Settled> {
  const factory = mode === 'restrict' ? globalThis.RestrictionTarget : globalThis.CropTarget
  const apply = mode === 'restrict' ? track.restrictTo : track.cropTo
  if (!factory || !apply) {
    return 'rejected'
  }
  return settleWithin(
    async () => apply.call(track, await factory.fromElement(element)),
    REGION_SETTLE_TIMEOUT_MS
  )
}

/** Restricts to the pane (drops overlays), else crops to its rect; never shares more than the pane. */
async function limitToPane(
  track: MediaStreamTrack,
  region: ScreenSharePaneRegion
): Promise<{ mode: RegionMode; element: HTMLElement }> {
  const attempts: { mode: RegionMode; element: HTMLElement }[] = []
  if (region.restrictTarget) {
    attempts.push({ mode: 'restrict', element: region.restrictTarget })
  }
  attempts.push({ mode: 'crop', element: region.cropTarget })
  for (const attempt of attempts) {
    // A pending (timed-out) call may still have applied; the frames tell.
    if ((await applyRegion(track, attempt.mode, attempt.element)) === 'rejected') {
      continue
    }
    if (await framesMatchAspect(track, attempt.element)) {
      // Size limits scale the whole window before the region is cut, so they stay window-sized.
      await settleWithin(
        () => track.applyConstraints(sizeConstraints(window.innerWidth, window.innerHeight)),
        REGION_SETTLE_TIMEOUT_MS
      )
      return attempt
    }
    // Why stop: a region that may still apply later cannot be mixed with the other kind.
    break
  }
  throw new ScreenShareCaptureError(
    'pane-not-isolated',
    'Orca could not limit sharing to that pane, so nothing is shared.'
  )
}

type ActiveCapture = { capture: ScreenShareCapture; end: (reason: ScreenShareEndReason) => void }

let active: ActiveCapture | null = null
let startGeneration = 0
let nextCaptureId = 1

/** Ends the current capture, if any. */
export function stopScreenShareCapture(reason: ScreenShareEndReason = 'stopped'): void {
  active?.end(reason)
}

/**
 * Captures Orca's main window, or one pane of it, as a video track. Main grants the request only
 * after `registerCaptureIntent`, so nothing but this call can start a capture. One capture at a
 * time: starting another ends the current one.
 */
export async function startScreenShareCapture(
  target: ScreenShareTarget,
  label: string
): Promise<ScreenShareCapture> {
  const api = window.api.screenShare
  if (!api || !navigator.mediaDevices?.getDisplayMedia) {
    throw new ScreenShareCaptureError('unsupported', 'Screen sharing needs the Orca desktop app.')
  }
  stopScreenShareCapture('replaced')
  const generation = ++startGeneration
  const worktreeId = useAppStore.getState().activeWorktreeId
  const region = target.target === 'pane' ? resolveScreenSharePaneRegion(target.paneId) : null
  if (target.target === 'pane' && !region) {
    throw new ScreenShareCaptureError('pane-missing', 'That pane is no longer on screen.')
  }
  if (!(await api.registerCaptureIntent())) {
    throw new ScreenShareCaptureError('refused', 'Orca refused to start the capture.')
  }

  let track: MediaStreamTrack | null = null
  let regionMode: RegionMode | null = null
  let regionElement: HTMLElement | null = null
  try {
    const options: DisplayMediaStreamOptions & ChromiumDisplayMediaOptions = {
      video: sizeConstraints(window.innerWidth, window.innerHeight),
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude'
    }
    const stream = await navigator.mediaDevices.getDisplayMedia(options)
    track = stream.getVideoTracks()[0] ?? null
    if (!track) {
      throw new ScreenShareCaptureError('refused', 'The capture produced no video.')
    }
    track.contentHint = 'text'
    if (region) {
      const limited = await limitToPane(track, region)
      regionMode = limited.mode
      regionElement = limited.element
    }
    if (generation !== startGeneration) {
      throw new ScreenShareCaptureError('refused', 'A newer capture replaced this one.')
    }
  } catch (error) {
    track?.stop()
    void api.reportCaptureEnded()
    throw error
  }

  const liveTrack = track
  const endedListeners = new Set<(reason: ScreenShareEndReason) => void>()
  let ended = false
  let watchTimer: ReturnType<typeof setInterval> | undefined
  let retargeting = false

  const end = (reason: ScreenShareEndReason): void => {
    if (ended) {
      return
    }
    ended = true
    clearInterval(watchTimer)
    liveTrack.removeEventListener('ended', onTrackEnded)
    window.removeEventListener('pagehide', onPageHide)
    liveTrack.stop()
    if (active?.capture === capture) {
      active = null
    }
    void api.reportCaptureEnded()
    for (const listener of endedListeners) {
      listener(reason)
    }
    endedListeners.clear()
  }
  const onTrackEnded = (): void => end('source-ended')
  const onPageHide = (): void => end('window-unloading')

  const watchPane = async (paneId: string): Promise<void> => {
    if (retargeting || ended) {
      return
    }
    const next = resolveScreenSharePaneRegion(paneId, worktreeId)
    if (!next) {
      if (!screenSharePaneExists(paneId, worktreeId)) {
        end('pane-closed')
      }
      return
    }
    const nextElement = regionMode === 'restrict' ? next.restrictTarget : next.cropTarget
    if (nextElement === regionElement) {
      return
    }
    // Another tab took the pane; follow it only with the same kind of region.
    if (!nextElement || !regionMode) {
      end('pane-changed')
      return
    }
    retargeting = true
    const outcome = await applyRegion(liveTrack, regionMode, nextElement)
    retargeting = false
    if (outcome === 'rejected') {
      end('pane-changed')
      return
    }
    regionElement = nextElement
  }

  const capture: ScreenShareCapture = {
    id: nextCaptureId++,
    track: liveTrack,
    target,
    label,
    stop: () => end('stopped'),
    onEnded: (listener) => {
      if (ended) {
        return () => {}
      }
      endedListeners.add(listener)
      return () => endedListeners.delete(listener)
    }
  }
  liveTrack.addEventListener('ended', onTrackEnded)
  window.addEventListener('pagehide', onPageHide)
  if (target.target === 'pane') {
    const paneId = target.paneId
    watchTimer = setInterval(() => void watchPane(paneId), PANE_WATCH_INTERVAL_MS)
  }
  active = { capture, end }
  return capture
}
