import type { ScreenShareTransport } from '../../../../shared/screen-share/screen-share-capture-types'

const UNAVAILABLE_KIND = 'unavailable'

/** The default: no media server is reachable, so plugins hear `transport_unavailable`. */
const unavailableTransport: ScreenShareTransport = {
  kind: UNAVAILABLE_KIND,
  publish: () => Promise.reject(new Error('No screen share transport is installed.')),
  subscribe: () => Promise.reject(new Error('No screen share transport is installed.'))
}

let transport: ScreenShareTransport = unavailableTransport

/** One transport per renderer; a LiveKit module registers itself here as one call. */
export function registerScreenShareTransport(next: ScreenShareTransport): void {
  transport = next
}

export function getScreenShareTransport(): ScreenShareTransport {
  return transport
}

export function isScreenShareTransportAvailable(): boolean {
  return transport.kind !== UNAVAILABLE_KIND
}
