import { z } from 'zod'
import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import {
  PLUGIN_TERMINAL_READ_MAX_LINES,
  PLUGIN_WORKSPACE_LIST_LIMIT
} from '../../../shared/plugins/workers/plugin-host-api-workspace-methods'
import {
  bind,
  type BoundPluginHostMethod,
  type PluginHostMethodContext
} from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import type { PluginHostRendererActions } from '../view/plugin-host-renderer-actions'
import { folderWorkspaceKey, parseWorkspaceKey } from '../../../shared/workspace-scope'
import { LOCAL_EXECUTION_HOST_ID, toRuntimeExecutionHostId } from '../../../shared/execution-host'
import { hostRpc, pluginServerWorkspaceId } from './plugin-host-server-routing'

/** The runtime RPC the `orca` CLI calls, run in process or on a paired server; rejects with the
 *  runtime's error. `beforeEffect` runs right before the runtime acts, after its own waits; a
 *  throw refuses it. `timeoutMs` bounds a call to a paired server. */
export type PluginRuntimeRpc = (
  method: string,
  params: unknown,
  options?: { signal?: AbortSignal; beforeEffect?: () => void; timeoutMs?: number }
) => Promise<unknown>

const api = PLUGIN_HOST_API
const DEFAULT_READ_LINES = 200

// The parts of each runtime answer a host method reads; anything else is dropped.
const worktreeListAnswer = z.object({
  worktrees: z.array(
    z.object({
      id: z.string(),
      repoId: z.string(),
      displayName: z.string(),
      path: z.string(),
      branch: z.string().optional(),
      hostId: z.string().optional(),
      identity: z.object({ key: z.string() }).optional()
    })
  ),
  totalCount: z.number().optional(),
  truncated: z.boolean().optional()
})
const repoListAnswer = z.object({
  repos: z.array(z.object({ id: z.string(), kind: z.string().optional() }))
})
const folderListAnswer = z.object({
  folderWorkspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      folderPath: z.string(),
      executionHostId: z.string().nullable().optional()
    })
  )
})
const terminalCreateAnswer = z.object({ terminal: z.object({ handle: z.string() }) })
const terminalReadAnswer = z.object({
  terminal: z.object({
    tail: z.array(z.string()),
    truncated: z.boolean().optional(),
    limited: z.boolean().optional()
  })
})
const agentLaunchAnswer = z.object({
  outcome: z.object({ kind: z.enum(['structured', 'terminal']), handle: z.string() })
})

function renderer(services: PluginHostServices): PluginHostRendererActions {
  if (!services.renderer) {
    throw new PluginHostCallError('unavailable', 'only the Orca desktop app can do this')
  }
  return services.renderer
}

function rpc(services: PluginHostServices): PluginRuntimeRpc {
  if (!services.runtimeRpc) {
    throw new PluginHostCallError('unavailable', 'this Orca host cannot run workspace actions')
  }
  return services.runtimeRpc
}

/** A runtime call that changes something: refused if the plugin lost approval, or its worker
 *  cancelled the call, at any point before the runtime acts. */
export function runtimeEffect(
  ctx: PluginHostMethodContext,
  method: string,
  params: unknown
): Promise<unknown> {
  return hostEffect(ctx, rpc(ctx.services), method, params)
}

/** `runtimeEffect` on the runtime `call` reaches: this host's or a paired server's. */
export function hostEffect(
  ctx: PluginHostMethodContext,
  call: PluginRuntimeRpc,
  method: string,
  params: unknown
): Promise<unknown> {
  ctx.scope.assertActive()
  return call(method, params, {
    ...(ctx.scope.signal ? { signal: ctx.scope.signal } : {}),
    beforeEffect: () => ctx.scope.assertActive()
  })
}

/**
 * The selector a listed workspace id names. Ids carry their host (`identity:`, unique across
 * twins on two hosts) or are folder keys; a bare id from elsewhere is taken as an exact id.
 */
export function workspaceSelector(workspaceId: string): string {
  return workspaceId.startsWith('identity:') ? workspaceId : `id:${workspaceId}`
}

/** `refs/heads/main` reads as `main`; a detached or folder workspace has none. */
function branchName(branch: string | undefined): string | null {
  const name = branch?.replace(/^refs\/heads\//, '') ?? ''
  return name || null
}

type ListedWorkspace = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  path: string
  branch: string | null
  hostId: string | null
  repoId: string | null
}

// A paired server answering slower than this is reported unreachable rather than awaited.
const SERVER_LIST_TIMEOUT_MS = 5000

/** One host's worktrees (and, for this host, its project folders), at most `limit`. */
async function listHostWorkspaces(
  call: PluginRuntimeRpc,
  environmentId: string | null,
  limit: number
): Promise<{ workspaces: ListedWorkspace[]; truncated: boolean }> {
  const options = environmentId ? { timeoutMs: SERVER_LIST_TIMEOUT_MS } : {}
  const [listed, repos, folderList] = await Promise.all([
    call('worktree.list', { limit: Math.max(1, limit) }, options),
    call('repo.list', {}, options),
    // A server's project-group folders have no host-qualified key a selector would take.
    environmentId ? { folderWorkspaces: [] } : call('folderWorkspace.list', undefined)
  ])
  const { worktrees, totalCount, truncated } = worktreeListAnswer.parse(listed)
  const folderRepos = new Set(
    repoListAnswer
      .parse(repos)
      .repos.filter((repo) => repo.kind === 'folder')
      .map((repo) => repo.id)
  )
  // A server's own SSH workspaces are served by no runtime this desktop can reach.
  const served = environmentId
    ? worktrees.filter(
        (worktree) => (worktree.hostId ?? LOCAL_EXECUTION_HOST_ID) === LOCAL_EXECUTION_HOST_ID
      )
    : worktrees
  const worktreeRows = served.slice(0, limit).map((worktree): ListedWorkspace => {
    const folder = folderRepos.has(worktree.repoId)
    return {
      id: environmentId
        ? pluginServerWorkspaceId(environmentId, worktree.id)
        : worktree.identity
          ? `identity:${worktree.identity.key}`
          : worktree.id,
      kind: folder ? 'folder' : 'worktree',
      name: worktree.displayName,
      path: worktree.path,
      branch: folder ? null : branchName(worktree.branch),
      hostId: environmentId ? toRuntimeExecutionHostId(environmentId) : (worktree.hostId ?? null),
      repoId: worktree.repoId
    }
  })
  // Project-group folders have no repo row; their key is what selectors take.
  const projectFolders = folderListAnswer
    .parse(folderList)
    .folderWorkspaces.map((folder): ListedWorkspace => ({
      id: folderWorkspaceKey(folder.id),
      kind: 'folder',
      name: folder.name,
      path: folder.folderPath,
      branch: null,
      hostId: folder.executionHostId ?? null,
      repoId: null
    }))
  const room = limit - worktreeRows.length
  return {
    workspaces: [...worktreeRows, ...projectFolders.slice(0, Math.max(0, room))],
    truncated:
      truncated === true ||
      (totalCount ?? worktrees.length) > worktrees.length ||
      served.length > worktreeRows.length ||
      projectFolders.length > room
  }
}

/**
 * What `workspace.list` answers: this host's worktrees and project folders, then the worktrees
 * of every paired Orca server that answers now. A server that is down or slow is named in
 * `unreachableHosts`; none is woken or started for a list.
 */
export async function listPluginWorkspaces(services: PluginHostServices) {
  const servers = services.pairedServers?.list() ?? []
  const unreachableHosts: string[] = []
  const [local, ...answers] = await Promise.all([
    listHostWorkspaces(rpc(services), null, PLUGIN_WORKSPACE_LIST_LIMIT),
    ...servers.map(async (server) => {
      const hostId = toRuntimeExecutionHostId(server.id)
      if (!server.reachable) {
        unreachableHosts.push(hostId)
        return null
      }
      return listHostWorkspaces(
        hostRpc(services, { kind: 'server', environmentId: server.id, hostId }),
        server.id,
        PLUGIN_WORKSPACE_LIST_LIMIT
      ).catch(() => {
        unreachableHosts.push(hostId)
        return null
      })
    })
  ])
  const workspaces = [...local.workspaces]
  let truncated = local.truncated
  for (const answer of answers) {
    if (!answer) {
      continue
    }
    const room = PLUGIN_WORKSPACE_LIST_LIMIT - workspaces.length
    workspaces.push(...answer.workspaces.slice(0, Math.max(0, room)))
    truncated ||= answer.truncated || answer.workspaces.length > room
  }
  return {
    workspaces,
    truncated,
    ...(unreachableHosts.length > 0 ? { unreachableHosts: unreachableHosts.sort() } : {})
  }
}

export const PLUGIN_WORKSPACE_ACTION_HANDLERS = {
  'workspace.list': bind(api['workspace.list'], (_params, { services }) =>
    listPluginWorkspaces(services)
  ),
  'workspace.open': bind(api['workspace.open'], async ({ workspaceId }, ctx) => {
    const scope = parseWorkspaceKey(workspaceId)
    if (scope?.type === 'folder') {
      // The runtime activates Git worktrees only; Orca's window shows a folder workspace.
      ctx.scope.assertActive()
      await renderer(ctx.services).openFolderWorkspace(scope.folderWorkspaceId)
      return { opened: true as const }
    }
    await runtimeEffect(ctx, 'worktree.activate', { worktree: workspaceSelector(workspaceId) })
    return { opened: true as const }
  }),
  'terminal.create': bind(api['terminal.create'], async (params, ctx) => {
    const answer = await runtimeEffect(ctx, 'terminal.create', {
      worktree: workspaceSelector(params.workspaceId),
      ...(params.title ? { title: params.title } : {}),
      ...(params.command ? { command: params.command } : {}),
      // A mod works beside the person: never reveal or focus the new terminal.
      presentation: 'background'
    })
    return { terminalId: terminalCreateAnswer.parse(answer).terminal.handle }
  }),
  'terminal.read': bind(api['terminal.read'], async (params, { services, scope }) => {
    const limit = Math.min(params.maxLines ?? DEFAULT_READ_LINES, PLUGIN_TERMINAL_READ_MAX_LINES)
    const answer = await rpc(services)(
      'terminal.read',
      { terminal: params.terminalId, limit },
      scope.signal ? { signal: scope.signal } : {}
    )
    const { tail, truncated, limited } = terminalReadAnswer.parse(answer).terminal
    return {
      lines: tail.slice(-limit),
      // `limited`: the runtime itself kept only the newest lines.
      truncated: truncated === true || limited === true || tail.length > limit
    }
  }),
  'agent.launch': bind(api['agent.launch'], async (params, ctx) => {
    const worktree = workspaceSelector(params.workspaceId)
    const answer = await runtimeEffect(ctx, 'agent.launch', {
      target: { kind: 'existing', worktree },
      agent: params.agent,
      // A terminal, so `terminal.read` and `terminal.sendText` reach the agent the call returns.
      surface: 'terminal',
      // A mod works beside the person: never take their focus.
      presentation: 'background',
      launchSource: 'plugin'
    })
    const terminalId = agentLaunchAnswer.parse(answer).outcome.handle
    if (params.prompt) {
      // Delivery waits for the agent's composer (up to a minute), longer than a host call may take.
      void runtimeEffect(ctx, 'agent.launch', {
        target: { kind: 'existing', worktree },
        agent: params.agent,
        reuseTerminal: { handle: terminalId },
        prompt: { text: params.prompt, delivery: 'submit' },
        presentation: 'background',
        launchSource: 'plugin'
      }).catch((error: unknown) => {
        ctx.scope.log?.(
          `agent.launch: the prompt did not reach ${terminalId}: ${error instanceof Error ? error.message : String(error)}`
        )
      })
    }
    return { terminalId }
  }),
  'editor.open': bind(api['editor.open'], async ({ workspaceId, path }, { services, scope }) => {
    scope.assertActive()
    await renderer(services).openFile(workspaceId, path)
    return { opened: true as const }
  }),
  'commands.run': bind(api['commands.run'], async ({ action }, { services, scope }) => {
    scope.assertActive()
    // Always Orca's own action, never a plugin command that replaces it: a replacement that
    // calls commands.run for the original would otherwise call itself.
    await renderer(services).runAction(action)
    return { ran: true as const }
  })
} satisfies Record<string, BoundPluginHostMethod>
