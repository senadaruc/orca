import { z } from 'zod'
import { PLUGIN_ENUM_SINCE_KEY } from '../manifest/plugin-engine-floor-keys'
import { PLUGIN_APPEARANCE_SINCE } from '../workers/plugin-host-api-appearance'
import { PLUGIN_SESSIONS_SINCE } from '../workers/plugin-host-api-session-methods'
import { PLUGIN_SCREEN_SHARE_SINCE } from '../workers/plugin-host-api-screen-share-methods'
import {
  pluginFieldDoc,
  PLUGIN_HOST_ACTIONS_SINCE,
  PLUGIN_MANIFEST_V2_SINCE,
  PLUGIN_SCHEMA_SINCE_V1
} from '../manifest/plugin-schema-field-docs'

/** Closed v0 capabilities fail unknown kinds instead of silently granting nothing. Consent binds capabilities and worker trust;
 * host boundaries enforce them across desktop, headless serve and relay. Scoped kinds remain future work. */

export const PLUGIN_CAPABILITY_KINDS = [
  'workspace:read',
  'workspace:write',
  'agent:read',
  'agent:launch',
  'terminal:send',
  'terminal:read',
  'notifications:show',
  'storage:own',
  'secrets:own',
  'settings:own',
  'appearance:write',
  'session:read',
  'session:write',
  'workspace:git',
  'screen:share',
  'screen:view'
] as const

export type PluginCapabilityKind = (typeof PLUGIN_CAPABILITY_KINDS)[number]

/** The release each capability arrived in; engines.orca must cover every one a plugin asks for. */
export const PLUGIN_CAPABILITY_SINCE: Record<PluginCapabilityKind, string> = {
  'workspace:read': PLUGIN_SCHEMA_SINCE_V1,
  'workspace:write': PLUGIN_HOST_ACTIONS_SINCE,
  'agent:read': PLUGIN_MANIFEST_V2_SINCE,
  'agent:launch': PLUGIN_HOST_ACTIONS_SINCE,
  'terminal:send': PLUGIN_SCHEMA_SINCE_V1,
  'terminal:read': PLUGIN_HOST_ACTIONS_SINCE,
  'notifications:show': PLUGIN_SCHEMA_SINCE_V1,
  'storage:own': PLUGIN_MANIFEST_V2_SINCE,
  'secrets:own': PLUGIN_MANIFEST_V2_SINCE,
  'settings:own': PLUGIN_SCHEMA_SINCE_V1,
  'appearance:write': PLUGIN_APPEARANCE_SINCE,
  'session:read': PLUGIN_SESSIONS_SINCE,
  'session:write': PLUGIN_SESSIONS_SINCE,
  'workspace:git': PLUGIN_SESSIONS_SINCE,
  'screen:share': PLUGIN_SCREEN_SHARE_SINCE,
  'screen:view': PLUGIN_SCREEN_SHARE_SINCE
}

/** Format 1 capability names and what each now grants. `events:subscribe` split by event domain. */
export const PLUGIN_V1_CAPABILITY_ALIASES: ReadonlyMap<string, readonly PluginCapabilityKind[]> =
  new Map([
    ['storage', ['storage:own']],
    ['secrets', ['secrets:own']],
    ['events:subscribe', ['workspace:read', 'agent:read']]
  ])

// Strict object (not a bare enum) so scoped fields can be added per-kind later
// without changing the manifest shape.
export const pluginCapabilitySchema = z
  .object({
    kind: z.enum(PLUGIN_CAPABILITY_KINDS).meta({
      ...pluginFieldDoc('Capability granted on user consent.', PLUGIN_SCHEMA_SINCE_V1),
      [PLUGIN_ENUM_SINCE_KEY]: PLUGIN_CAPABILITY_SINCE
    })
  })
  .strict()
  .meta({ id: 'Capability', description: 'A host API the plugin may call once the user consents.' })

export type PluginCapability = z.infer<typeof pluginCapabilitySchema>

/** Consent copy shown verbatim; describe only what the host actually enforces. */
export const PLUGIN_CAPABILITY_DESCRIPTIONS: Record<PluginCapabilityKind, string> = {
  'workspace:read':
    'Read the name, branch, and terminal list of your focused workspace, and get notified when workspaces are created or removed',
  'workspace:write': 'Open your workspaces and their files in Orca, and run its built-in commands',
  'agent:read': 'Get notified when agent status changes',
  'agent:launch': 'Start agents in your workspaces, local and SSH',
  'terminal:send': 'Type and run commands in your terminals, local and SSH',
  'terminal:read': 'Read the output of your terminals, local and SSH',
  'notifications:show': 'Show desktop notifications labeled with the plugin name',
  'storage:own': "Store data in the plugin's own storage folder",
  'secrets:own': "Store and read secrets in the plugin's own encrypted file",
  'settings:own': "Read and change the plugin's own settings",
  'appearance:write': 'Publish and select desktop application, editor and terminal colors',
  'session:read':
    'Read your agent chats, local and SSH, including their messages, tool output and Claude transcripts, and get notified when they change',
  'session:write':
    'Send messages to your agent chats, local and SSH, and open chats handed over to you, resuming their Claude transcripts',
  'workspace:git':
    'Run git commands in your workspaces on the hosts they live on, local and SSH, including push and fetch with your git credentials',
  'screen:share':
    "Ask you to share this Orca window or one pane with the plugin's media server; Orca shows its own picker every time and a sharing indicator you can stop",
  'screen:view': "Open Orca's viewer window on a screen shared through the plugin's media server"
}

/** Canonicalize order, duplicates and field order so equivalent grants preserve consent across manifest formatting changes. */
export function canonicalizeCapabilitySet(capabilities: readonly PluginCapability[]): string {
  return JSON.stringify([...new Set(capabilities.map(canonicalizeCapability))].sort())
}

/** One grant, key-sorted, so a scoped field such as hosts counts as part of what is granted. */
export function canonicalizeCapability(capability: PluginCapability): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(capability).sort(([a], [b]) => a.localeCompare(b)))
  )
}

export function capabilityKinds(capabilities: readonly PluginCapability[]): PluginCapabilityKind[] {
  return [...new Set(capabilities.map((capability) => capability.kind))]
}
