import {
  capabilityKinds,
  type PluginCapability,
  type PluginCapabilityKind
} from './plugin-capabilities'
import {
  pluginExecutionProfile,
  type PluginExecutionProfile
} from '../contributions/plugin-execution-profile'

/** Capabilities only a full-access worker can use: panels get no host method for them. */
const WORKER_ONLY_CAPABILITIES: ReadonlySet<string> = new Set<PluginCapabilityKind>([
  'terminal:send',
  'terminal:read',
  'workspace:write',
  'agent:launch',
  'appearance:write',
  'session:read',
  'session:write',
  'workspace:git',
  'screen:share',
  'screen:view'
])

/** Whether a plugin of this profile can ever exercise the capability, so consent may name it. */
export function pluginCapabilityReachable(
  kind: string,
  execution: PluginExecutionProfile
): boolean {
  return execution === 'trusted-worker' || !WORKER_ONLY_CAPABILITIES.has(kind)
}

/** Drops grants the plugin can never use, so approvals never warn about them. */
export function reachablePluginCapabilities<T extends { kind: string }>(
  capabilities: readonly T[],
  execution: PluginExecutionProfile
): T[] {
  return capabilities.filter((capability) => pluginCapabilityReachable(capability.kind, execution))
}

/** The grants a plugin's calls and events are checked against: consent never names an
 *  unreachable one, so it never takes effect, whatever the manifest format. */
export function effectivePluginCapabilityKinds(
  manifest: Parameters<typeof pluginExecutionProfile>[0] & {
    capabilities: readonly PluginCapability[]
  }
): PluginCapabilityKind[] {
  return capabilityKinds(
    reachablePluginCapabilities(manifest.capabilities, pluginExecutionProfile(manifest))
  )
}
