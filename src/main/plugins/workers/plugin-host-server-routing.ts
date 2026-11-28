import { parseExecutionHostId, toRuntimeExecutionHostId } from '../../../shared/execution-host'
import {
  composeWorktreeHostIdentity,
  getExecutionHostIdFromWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity,
  isWorktreeHostIdentity
} from '../../../shared/worktree/host-qualified-identity'
import type { RuntimeRpcResponse } from '../../../shared/runtime-rpc-envelope'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import type { PluginRuntimeRpc } from './plugin-host-workspace-method-bindings'

/** The Orca servers this desktop is paired with (SSH-managed, direct or WSL), as plugins reach
 *  them: never starting a stopped WSL host, and only through the desktop's own pairing. */
export type PluginPairedServers = {
  list(): { id: string; name: string; reachable: boolean }[]
  call(
    environmentId: string,
    method: string,
    params: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<RuntimeRpcResponse<unknown>>
}

/** Where a plugin-facing id points: this host's runtime, or a paired server's. */
export type PluginHostRoute =
  | { kind: 'local' }
  | { kind: 'server'; environmentId: string; hostId: `runtime:${string}` }

const IDENTITY_PREFIX = 'identity:'

/** The `workspace.list` id of a paired server's worktree; its host travels in the id. */
export function pluginServerWorkspaceId(environmentId: string, worktreeId: string): string {
  return `${IDENTITY_PREFIX}${composeWorktreeHostIdentity(toRuntimeExecutionHostId(environmentId), worktreeId)}`
}

/** The id `sessions.*` gives a paired server's chat: `runtime:<server>|<session id>`. */
export function pluginServerSessionId(environmentId: string, sessionId: string): string {
  return composeWorktreeHostIdentity(toRuntimeExecutionHostId(environmentId), sessionId)
}

/** A host-qualified id whose host is a paired server, as that server's own id; else null. */
function serverPart(qualified: string): { route: PluginHostRoute; id: string } | null {
  if (!isWorktreeHostIdentity(qualified)) {
    return null
  }
  const host = parseExecutionHostId(getExecutionHostIdFromWorktreeHostIdentity(qualified))
  if (host?.kind !== 'runtime') {
    return null
  }
  return {
    route: { kind: 'server', environmentId: host.environmentId, hostId: host.id },
    id: getWorktreeIdFromHostIdentity(qualified)
  }
}

/** The runtime selector a `workspace.list` id names, and the host whose runtime resolves it. */
export function routePluginWorkspace(workspaceId: string): {
  route: PluginHostRoute
  selector: string
} {
  const server = workspaceId.startsWith(IDENTITY_PREFIX)
    ? serverPart(workspaceId.slice(IDENTITY_PREFIX.length))
    : null
  if (server) {
    return { route: server.route, selector: `id:${server.id}` }
  }
  return {
    route: { kind: 'local' },
    selector: workspaceId.startsWith(IDENTITY_PREFIX) ? workspaceId : `id:${workspaceId}`
  }
}

/** A `sessions.*` id as the host that keeps the chat knows it. */
export function routePluginSession(sessionId: string): {
  route: PluginHostRoute
  sessionId: string
} {
  const server = serverPart(sessionId)
  return server
    ? { route: server.route, sessionId: server.id }
    : { route: { kind: 'local' }, sessionId }
}

type RoutingServices = Pick<PluginHostServices, 'runtimeRpc' | 'pairedServers'>

function pairedServers(services: RoutingServices): PluginPairedServers {
  if (!services.pairedServers) {
    throw new PluginHostCallError('unavailable', 'this Orca host reaches no paired Orca server')
  }
  return services.pairedServers
}

function serverName(services: RoutingServices, environmentId: string): string {
  return (
    services.pairedServers?.list().find((server) => server.id === environmentId)?.name ??
    environmentId
  )
}

/**
 * The runtime RPC of the host a route names. A server's answer error keeps its code in the
 * message; a server whose Orca lacks the method says it needs updating.
 */
export function hostRpc(services: RoutingServices, route: PluginHostRoute): PluginRuntimeRpc {
  if (route.kind === 'local') {
    if (!services.runtimeRpc) {
      throw new PluginHostCallError('unavailable', 'this Orca host cannot run workspace actions')
    }
    return services.runtimeRpc
  }
  const servers = pairedServers(services)
  return async (method, params, options = {}) => {
    options.signal?.throwIfAborted()
    options.beforeEffect?.()
    const response = await servers.call(route.environmentId, method, params, {
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.signal ? { signal: options.signal } : {})
    })
    if (response.ok) {
      return response.result
    }
    if (response.error.code === 'method_not_found') {
      throw new PluginHostCallError(
        'unavailable',
        `host_update_required: the Orca server ${serverName(services, route.environmentId)} has no ${method}; update it to this Orca's version`
      )
    }
    // A plain runtime failure's message already leads with its reason.
    throw new PluginHostCallError(
      'action_failed',
      response.error.code === 'runtime_error'
        ? response.error.message
        : `${response.error.code}: ${response.error.message}`
    )
  }
}
