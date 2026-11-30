import { z } from 'zod'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** First release with `screen:share`, `screen:view`, `screenShare.*` and the screen events. */
// Why newer than the sessions API: an Orca that predates `screen:*` must refuse such a plugin by
// its engines range ("requires Orca …") rather than by its closed capability enum.
export const PLUGIN_SCREEN_SHARE_SINCE = '1.4.255'

export const PLUGIN_SCREEN_SHARE_ID_MAX_LENGTH = 128
export const PLUGIN_SCREEN_SHARE_TITLE_MAX_LENGTH = 120
export const PLUGIN_SCREEN_SHARE_URL_MAX_LENGTH = 2048
export const PLUGIN_SCREEN_SHARE_TOKEN_MAX_LENGTH = 8192
/** The media server schemes a transport may be handed; `orca-loopback:` is the dev test transport. */
export const PLUGIN_SCREEN_SHARE_URL_PROTOCOLS = ['wss:', 'https:', 'orca-loopback:'] as const
/** Unencrypted schemes, accepted only for a media server on this machine (local development). */
export const PLUGIN_SCREEN_SHARE_LOOPBACK_URL_PROTOCOLS = ['ws:', 'http:'] as const
/** How long Orca waits for the owning plugin's `screenShare.provideMedia` answer. */
export const PLUGIN_SCREEN_SHARE_MEDIA_TIMEOUT_MS = 15_000
/** A viewer that shows no track this long after opening ends with `transport_ended`. */
export const PLUGIN_SCREEN_SHARE_VIEWER_CONNECT_TIMEOUT_MS = 60_000

export const PLUGIN_SCREEN_SHARE_TARGETS = ['window', 'pane'] as const

/** Why `screenShare.start` did not start a share. */
export const PLUGIN_SCREEN_SHARE_START_REFUSALS = [
  /** The person closed Orca's picker. */
  'cancelled',
  /** Another share is going out, or another picker is open. */
  'busy',
  /** This Orca has no media transport to publish with. */
  'transport_unavailable',
  /** No Orca window can show the picker (a headless serve, or the window is gone). */
  'unsupported',
  /** The capture did not start. */
  'capture_failed',
  /** The transport could not publish the capture. */
  'publish_failed'
] as const

/** Why a share or a viewer ended. */
export const PLUGIN_SCREEN_SHARE_END_REASONS = [
  /** The person stopped it in Orca (the sharing pill, or the viewer window closed). */
  'stopped_by_user',
  /** The plugin called `screenShare.stop`. */
  'stopped_by_plugin',
  /** The shared pane was closed, or it now shows something the share cannot follow. */
  'pane_closed',
  /** The media connection ended. */
  'transport_ended',
  /** Orca's window reloaded or closed. */
  'window_closed',
  /** Another share or viewer took its place. */
  'replaced',
  /** The plugin was disabled or removed, or its worker crashed. */
  'plugin_stopped'
] as const

export const pluginScreenShareIdSchema = z
  .string()
  .min(1)
  .max(PLUGIN_SCREEN_SHARE_ID_MAX_LENGTH)
  .regex(/^[A-Za-z0-9._:-]+$/, 'letters, digits, . _ : - only')

const titleSchema = z.string().trim().min(1).max(PLUGIN_SCREEN_SHARE_TITLE_MAX_LENGTH)

// The URL parser normalizes 127.1 and 0x7f.0.0.1 to dotted IPv4 and wraps IPv6 in brackets.
function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127\.(?:\d{1,3})\.(?:\d{1,3})\.(?:\d{1,3})$/.test(hostname)
  )
}

export function isAllowedScreenShareMediaUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  const { protocol, hostname } = url
  return (
    PLUGIN_SCREEN_SHARE_URL_PROTOCOLS.some((allowed) => allowed === protocol) ||
    (PLUGIN_SCREEN_SHARE_LOOPBACK_URL_PROTOCOLS.some((allowed) => allowed === protocol) &&
      isLoopbackHostname(hostname))
  )
}

/** Where the media goes; the token stays in memory and reaches only the renderer that connects. */
const mediaSchema = z.strictObject({
  url: z
    .string()
    .min(1)
    .max(PLUGIN_SCREEN_SHARE_URL_MAX_LENGTH)
    .refine(
      isAllowedScreenShareMediaUrl,
      'a wss: / https: / orca-loopback: URL, or ws: / http: on localhost, 127.0.0.0/8 or ::1'
    ),
  token: z.string().min(1).max(PLUGIN_SCREEN_SHARE_TOKEN_MAX_LENGTH)
})

const mediaRequestIdSchema = z.string().min(1).max(PLUGIN_SCREEN_SHARE_ID_MAX_LENGTH)

const isSupportedResult = z.object({
  /** This Orca can capture its own window here (the desktop app). */
  supported: z.boolean(),
  targets: z.array(z.enum(PLUGIN_SCREEN_SHARE_TARGETS)),
  /** A media transport is installed, so `start` and `view` can connect. */
  transport: z.boolean()
})

const startParams = z.strictObject({
  shareId: pluginScreenShareIdSchema,
  /** Where the share goes, shown in the picker and the sharing pill as the plugin's words. */
  title: titleSchema
})
const startResult = z.union([
  z.object({ started: z.literal(true), target: z.enum(PLUGIN_SCREEN_SHARE_TARGETS) }),
  z.object({ started: z.literal(false), reason: z.enum(PLUGIN_SCREEN_SHARE_START_REFUSALS) })
])

const stopParams = z.strictObject({ shareId: pluginScreenShareIdSchema })
const stopResult = z.object({
  /** False when this plugin has no share going out under that id. */
  stopped: z.boolean()
})

const viewParams = z.strictObject({
  shareId: pluginScreenShareIdSchema,
  /** The viewer window's heading, shown as the plugin's words. */
  title: titleSchema,
  /** Who shares, shown as the plugin's words. */
  sharerName: titleSchema.optional()
})
const viewResult = z.union([
  z.object({ opened: z.literal(true) }),
  z.object({ opened: z.literal(false), reason: z.enum(['transport_unavailable', 'unsupported']) })
])

const provideMediaParams = z.strictObject({
  shareId: pluginScreenShareIdSchema,
  /** From the `screen.share.media_needed` or `screen.view.media_needed` event being answered. */
  requestId: mediaRequestIdSchema,
  media: mediaSchema
})
const provideMediaResult = z.union([
  z.object({ accepted: z.literal(true) }),
  /** No such open request for this plugin: never asked, already answered, expired or cancelled. */
  z.object({ accepted: z.literal(false), reason: z.literal('unknown_request') })
])

/** Worker-only screen sharing: Orca's own picker and pill decide and show what is shared. */
export const PLUGIN_SCREEN_SHARE_METHODS_API = {
  'screenShare.isSupported': spec({
    summary:
      'Whether this Orca can share its window or one pane, and whether a media transport is installed.',
    since: 5,
    scope: 'desktop',
    capability: null,
    mutation: false,
    surfaces: WORKER_ONLY,
    params: z.strictObject({}).optional(),
    result: isSupportedResult
  }),
  'screenShare.start': spec({
    summary:
      "Asks the person to share: Orca's picker names the plugin and `title` and lets them pick this window or one pane, or cancel; the plugin never picks or skips it. Once they pick, `screen.share.media_needed` asks for the media server; answer with `screenShare.provideMedia`. Resolves once the share is live or refused. One share at a time; `screen.share.ended` says when it stops.",
    since: 5,
    scope: 'desktop',
    capability: 'screen:share',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: startParams,
    result: startResult
  }),
  'screenShare.stop': spec({
    summary: "Stops this plugin's share; `screen.share.ended` follows with `stopped_by_plugin`.",
    since: 5,
    scope: 'desktop',
    capability: 'screen:share',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: stopParams,
    result: stopResult
  }),
  'screenShare.view': spec({
    summary:
      "Opens Orca's viewer window on a share. `screen.view.media_needed` asks for the media server; answer with `screenShare.provideMedia`. Resolves once the viewer has it (`transport_unavailable` when no answer comes). Closing it stops viewing and fires `screen.view.ended`.",
    since: 5,
    scope: 'desktop',
    capability: 'screen:view',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: viewParams,
    result: viewResult
  }),
  'screenShare.stopView': spec({
    summary: `Closes the viewer this plugin opened on that share; \`screen.view.ended\` follows with \`stopped_by_plugin\`. A viewer that shows no picture ${PLUGIN_SCREEN_SHARE_VIEWER_CONNECT_TIMEOUT_MS / 1000} s after opening ends on its own with \`transport_ended\`.`,
    since: 5,
    scope: 'desktop',
    capability: 'screen:view',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: stopParams,
    result: z.object({
      /** False when this plugin has no viewer open on that share. */
      stopped: z.boolean()
    })
  }),
  'screenShare.provideMedia': spec({
    summary: `Answers one \`screen.share.media_needed\` or \`screen.view.media_needed\` with the media server URL and a fresh token, within ${PLUGIN_SCREEN_SHARE_MEDIA_TIMEOUT_MS / 1000} s. Each request takes one answer, from the plugin it was sent to; Orca asks again whenever the transport reconnects.`,
    since: 5,
    scope: 'desktop',
    capability: null,
    mutation: true,
    surfaces: WORKER_ONLY,
    params: provideMediaParams,
    result: provideMediaResult
  })
}
