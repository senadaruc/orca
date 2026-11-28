import { create } from 'zustand'
import type {
  ScreenShareCapture,
  ScreenShareEndReason,
  ScreenShareTarget,
  ScreenShareTrackSink
} from '../../../../shared/screen-share/screen-share-capture-types'
import { startScreenShareCapture } from './screen-share-capture'

type ScreenShareSessionState = {
  capture: ScreenShareCapture | null
  pickerOpen: boolean
  /** Why the last capture ended on its own, for a one-time notice; cleared when read. */
  lastEndReason: ScreenShareEndReason | null
}

export const useScreenShareSessionStore = create<ScreenShareSessionState>()(() => ({
  capture: null,
  pickerOpen: false,
  lastEndReason: null
}))

const sinks = new Set<ScreenShareTrackSink>()
const detachBySink = new Map<ScreenShareTrackSink, () => void>()

function attachSink(sink: ScreenShareTrackSink, capture: ScreenShareCapture): void {
  try {
    detachBySink.set(sink, sink.attach(capture))
  } catch (error) {
    console.error('[screen-share] A sink failed to take the track:', error)
  }
}

function detachAllSinks(): void {
  for (const detach of detachBySink.values()) {
    try {
      detach()
    } catch (error) {
      console.error('[screen-share] A sink failed to release the track:', error)
    }
  }
  detachBySink.clear()
}

/** Where a transport takes the track: attached to the current capture and every later one. */
export function registerScreenShareSink(sink: ScreenShareTrackSink): () => void {
  sinks.add(sink)
  const current = useScreenShareSessionStore.getState().capture
  if (current) {
    attachSink(sink, current)
  }
  return () => {
    sinks.delete(sink)
    detachBySink.get(sink)?.()
    detachBySink.delete(sink)
  }
}

export function openScreenSharePicker(): void {
  useScreenShareSessionStore.setState({ pickerOpen: true })
}

export function closeScreenSharePicker(): void {
  useScreenShareSessionStore.setState({ pickerOpen: false })
}

export async function startScreenShare(target: ScreenShareTarget, label: string): Promise<void> {
  const capture = await startScreenShareCapture(target, label)
  capture.onEnded((reason) => {
    detachAllSinks()
    if (useScreenShareSessionStore.getState().capture === capture) {
      useScreenShareSessionStore.setState({
        capture: null,
        lastEndReason: reason === 'stopped' || reason === 'replaced' ? null : reason
      })
    }
  })
  useScreenShareSessionStore.setState({ capture, lastEndReason: null })
  for (const sink of sinks) {
    attachSink(sink, capture)
  }
}

// A hot-replaced store would orphan the capture from its indicator; end it instead.
import.meta.hot?.dispose(() => useScreenShareSessionStore.getState().capture?.stop())
