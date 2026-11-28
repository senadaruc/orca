import { createRuntimeEnvironmentMobileRelayHosts } from '../ipc/runtime-environments/runtime-environment-mobile-relay-hosts'
import type { MobileDesktopRelayHosts } from '../runtime/mobile-desktop-relay/mobile-desktop-relay-hosts'
import type { PluginPairedServers } from './workers/plugin-host-server-routing'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PluginService } from './plugin-service'
import type { PluginRuntimeDelegate } from './workers/plugin-host-service-bindings'
import { bindPluginRuntime } from './plugin-runtime-binding'

/**
 * Paired servers as plugins reach them: through the same calls a paired phone's requests take,
 * which never start this desktop's stopped WSL host. A server counts as reachable while its last
 * verified status stands.
 */
export function pluginPairedServers(): PluginPairedServers {
  let hosts: MobileDesktopRelayHosts | null = null
  const resolve = (): MobileDesktopRelayHosts =>
    (hosts ??= createRuntimeEnvironmentMobileRelayHosts())
  return {
    list: () => {
      const { environments, statusByEnvironmentId } = resolve().list()
      return environments.map((environment) => ({
        id: environment.id,
        name: environment.name,
        reachable:
          Boolean(statusByEnvironmentId.get(environment.id)?.status) &&
          !environment.stoppedOnDesktop &&
          !environment.unavailableOnDesktop
      }))
    },
    call: (environmentId, method, params, options) =>
      resolve().call({ environmentId }, method, params, options)
  }
}

/** The desktop's plugin runtime binding: main's runtime plus the servers it is paired with. */
export function bindDesktopPluginRuntime(
  service: PluginService,
  runtime: OrcaRuntimeService,
  hookServer: Parameters<typeof bindPluginRuntime>[2]
): PluginRuntimeDelegate {
  return bindPluginRuntime(service, runtime, hookServer, pluginPairedServers())
}
