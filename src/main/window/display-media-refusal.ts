import type { Streams } from 'electron'

/** Electron refuses the page, then throws "no video stream was provided"; swallow that throw. */
export function refuseDisplayMediaRequest(callback: (streams: Streams) => void): void {
  try {
    callback({})
  } catch {
    // The refusal has already reached the page.
  }
}
