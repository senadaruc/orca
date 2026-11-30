import type {
  ScreenShareMediaEndpoint,
  ScreenShareMediaSource,
  ScreenShareTransport
} from '../../../../shared/screen-share/screen-share-capture-types'
import { isAllowedScreenShareMediaUrl } from '../../../../shared/plugins/workers/plugin-host-api-screen-share-methods'
import { createLoopbackScreenShareTransport } from './loopback-screen-share-transport'
import type { ScreenShareLoopbackSignalling } from './loopback-screen-share-transport'
import { livekitScreenShareTransport } from './livekit-screen-share-transport'
import { registerScreenShareTransport } from './screen-share-transport-registry'

/** Hands the endpoint already fetched to the first call, then asks the plugin again as usual. */
function replayFirst(
  first: ScreenShareMediaEndpoint,
  getMedia: ScreenShareMediaSource
): ScreenShareMediaSource {
  let pending: ScreenShareMediaEndpoint | null = first
  return () => {
    const endpoint = pending
    pending = null
    return endpoint ? Promise.resolve(endpoint) : getMedia()
  }
}

/** The plugin's media URL picks the transport: `orca-loopback:` the dev loopback, else LiveKit. */
function routeByMediaUrl(loopback: ScreenShareTransport | null): ScreenShareTransport {
  const pick = (url: string): ScreenShareTransport => {
    if (new URL(url).protocol === 'orca-loopback:') {
      if (loopback) {
        return loopback
      }
    } else if (isAllowedScreenShareMediaUrl(url)) {
      return livekitScreenShareTransport
    }
    throw new Error('No screen share transport serves this media server.')
  }
  return {
    kind: loopback ? 'livekit+loopback' : 'livekit',
    async publish(request) {
      const first = await request.getMedia()
      return pick(first.url).publish({
        ...request,
        getMedia: replayFirst(first, request.getMedia)
      })
    },
    async subscribe(request) {
      const first = await request.getMedia()
      return pick(first.url).subscribe({
        ...request,
        getMedia: replayFirst(first, request.getMedia)
      })
    }
  }
}

/** Installs this renderer's transport; dev builds also get the same-machine loopback. */
export function installScreenShareTransport(
  loopbackSignalling: ScreenShareLoopbackSignalling | null
): void {
  registerScreenShareTransport(
    routeByMediaUrl(
      import.meta.env.DEV && loopbackSignalling
        ? createLoopbackScreenShareTransport(loopbackSignalling)
        : null
    )
  )
}
