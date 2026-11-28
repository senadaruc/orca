export type ScreenShareApi = {
  /** One-shot: lets the next getDisplayMedia from this window's top frame, within seconds, capture it. */
  registerCaptureIntent: () => Promise<boolean>
  /** Lets main restore background throttling once no capture runs. */
  reportCaptureEnded: () => Promise<void>
}
