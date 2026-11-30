import type {
  ScreenShareMediaEndpoint,
  ScreenShareMediaSource,
  ScreenShareTransport
} from '../../../../shared/screen-share/screen-share-capture-types'
import { isAllowedScreenShareMediaUrl } from '../../../../shared/plugins/workers/plugin-host-api-screen-share-methods'
import { createLoopbackScreenShareTransport } from './loopback-screen-share-transport'
import type { ScreenShareLoopbackSignalling } from './loopback-screen-share-transport'
import { isLivekitMediaUrl, livekitScreenShareTransport } from './livekit-screen-share-transport'
import { registerScreenShareTransport } from './screen-share-transport-registry'

/** Scheme and host: the part of the media server a later answer may not change. */
function mediaServerOf(url: string): string {
  const { protocol, host } = new URL(url)
  return `${protocol}//${host}`
}

/**
 * Hands the endpoint already fetched to the first call, then asks the plugin again as usual; every
 * answer must stay on the first one's server, so a reconnect cannot move the share elsewhere.
 */
function pinnedToFirst(
  first: ScreenShareMediaEndpoint,
  getMedia: ScreenShareMediaSource
): ScreenShareMediaSource {
  const server = mediaServerOf(first.url)
  let pending: ScreenShareMediaEndpoint | null = first
  return async () => {
    const endpoint = pending ?? (await getMedia())
    pending = null
    if (!isAllowedScreenShareMediaUrl(endpoint.url) || mediaServerOf(endpoint.url) !== server) {
      throw new Error('The plugin answered with another media server.')
    }
    return endpoint
  }
}

/** The plugin's media URL picks the transport: `orca-loopback:` the dev loopback, else LiveKit. */
function routeByMediaUrl(loopback: ScreenShareTransport | null): ScreenShareTransport {
  const pick = (url: string): ScreenShareTransport => {
    if (new URL(url).protocol === 'orca-loopback:') {
      if (loopback) {
        return loopback
      }
    } else if (isLivekitMediaUrl(url)) {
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
        getMedia: pinnedToFirst(first, request.getMedia)
      })
    },
    async subscribe(request) {
      const first = await request.getMedia()
      return pick(first.url).subscribe({
        ...request,
        getMedia: pinnedToFirst(first, request.getMedia)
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
