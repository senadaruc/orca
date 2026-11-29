import { z } from 'zod'
import { PLUGIN_SESSION_LIST_LIMIT } from '../../../shared/plugins/workers/plugin-host-api-session-methods'
import { getRepoIdFromWorktreeId, worktreeIdentityKey } from '../../../shared/worktree/id'
import { LOCAL_EXECUTION_HOST_ID, toRuntimeExecutionHostId } from '../../../shared/execution-host'
import { pluginGitRemoteUrl } from './plugin-git-remote-url'
import type { PluginHostServices } from './plugin-host-method-bindings'
import type { PluginRuntimeRpc } from './plugin-host-workspace-method-bindings'
import type { PluginAgentSessionRecordRow } from './plugin-host-session-method-bindings'
import {
  hostRpc,
  pluginServerSessionId,
  pluginServerWorkspaceId,
  type PluginHostRoute
} from './plugin-host-server-routing'

const TITLE_MAX = 512
// A paired server answering slower than this is reported unreachable rather than awaited.
const SERVER_LIST_TIMEOUT_MS = 5000

const worktreeListAnswer = z.object({
  worktrees: z.array(
    z.object({
      id: z.string(),
      branch: z.string().optional(),
      hostId: z.string().optional(),
      identity: z.object({ key: z.string() }).optional()
    })
  )
})
const repoListAnswer = z.object({
  repos: z.array(
    z.object({
      id: z.string(),
      executionHostId: z.string().nullable().optional(),
      connectionId: z.string().nullable().optional(),
      gitRemoteIdentity: z.object({ remoteUrl: z.string() }).nullable().optional()
    })
  )
})
const recordRowAnswer = z.object({
  sessionId: z.string(),
  agent: z.string(),
  title: z.string().nullable(),
  status: z.enum(['working', 'attention', 'idle']).nullable(),
  executionHostId: z.string(),
  wslDistro: z.string().nullable(),
  workspaceId: z.string(),
  workspaceKind: z.string(),
  launchDirectory: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number()
})
const recordListAnswer = z.object({ sessions: z.array(recordRowAnswer), truncated: z.boolean() })

function branchName(branch: string | undefined): string | undefined {
  return branch?.replace(/^refs\/heads\//, '') || undefined
}

function hostOf(hostId: string | null | undefined): string {
  return hostId || LOCAL_EXECUTION_HOST_ID
}

/** Branches and remotes from the lists `workspace.list` reads on one host; a failed lookup leaves
 *  them out. */
export async function workspaceFacts(call: PluginRuntimeRpc): Promise<{
  branch: (row: PluginAgentSessionRecordRow) => string | undefined
  remoteUrl: (row: PluginAgentSessionRecordRow) => string | undefined
  /** The id `workspace.list` gives the chat's worktree on this host; the record's own id else. */
  workspaceId: (row: PluginAgentSessionRecordRow) => string
}> {
  const [worktrees, repos] = await Promise.allSettled([
    call('worktree.list', { limit: PLUGIN_SESSION_LIST_LIMIT }),
    call('repo.list', {})
  ])
  const worktreeRows =
    worktrees.status === 'fulfilled'
      ? (worktreeListAnswer.safeParse(worktrees.value).data?.worktrees ?? [])
      : []
  const repoRows =
    repos.status === 'fulfilled' ? (repoListAnswer.safeParse(repos.value).data?.repos ?? []) : []
  const branches = new Map(
    worktreeRows.map((row) => [`${hostOf(row.hostId)}\0${worktreeIdentityKey(row.id)}`, row.branch])
  )
  const identities = new Map(
    worktreeRows.flatMap((row) =>
      row.identity
        ? [[`${hostOf(row.hostId)}\0${worktreeIdentityKey(row.id)}`, row.identity.key] as const]
        : []
    )
  )
  const remotes = new Map<string, string>()
  for (const repo of repoRows) {
    const host = repo.executionHostId ?? (repo.connectionId ? `ssh:${repo.connectionId}` : null)
    const remote = repo.gitRemoteIdentity && pluginGitRemoteUrl(repo.gitRemoteIdentity.remoteUrl)
    if (remote) {
      remotes.set(`${hostOf(host)}\0${repo.id}`, remote)
    }
  }
  return {
    branch: (row) =>
      row.workspaceKind === 'git-worktree'
        ? branchName(
            branches.get(`${row.executionHostId}\0${worktreeIdentityKey(row.workspaceId)}`)
          )
        : undefined,
    remoteUrl: (row) =>
      row.workspaceKind === 'git-worktree'
        ? remotes.get(`${row.executionHostId}\0${getRepoIdFromWorktreeId(row.workspaceId)}`)
        : undefined,
    workspaceId: (row) => {
      const key =
        row.workspaceKind === 'git-worktree'
          ? identities.get(`${row.executionHostId}\0${worktreeIdentityKey(row.workspaceId)}`)
          : undefined
      return key ? `identity:${key}` : row.workspaceId
    }
  }
}

export function listRow(
  record: PluginAgentSessionRecordRow,
  facts: Awaited<ReturnType<typeof workspaceFacts>>
) {
  const branch = facts.branch(record)
  const remoteUrl = facts.remoteUrl(record)
  return {
    ...record,
    title: record.title?.slice(0, TITLE_MAX) ?? null,
    workspaceKind: record.workspaceKind === 'folder' ? ('folder' as const) : ('worktree' as const),
    ...(branch ? { branch } : {}),
    ...(remoteUrl ? { remoteUrl } : {})
  }
}

export type PluginSessionListRow = ReturnType<typeof listRow>

/**
 * A server's chat as `sessions.*` names it: its session and workspace ids carry the server, and
 * its host is the server. Null for a chat the server itself runs over SSH: no host here serves it.
 */
function serverRow(environmentId: string, row: PluginSessionListRow): PluginSessionListRow | null {
  if (row.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
    return null
  }
  return {
    ...row,
    sessionId: pluginServerSessionId(environmentId, row.sessionId),
    executionHostId: toRuntimeExecutionHostId(environmentId),
    workspaceId:
      row.workspaceKind === 'worktree'
        ? pluginServerWorkspaceId(environmentId, row.workspaceId)
        : pluginServerSessionId(environmentId, row.workspaceId)
  }
}

/** One server's chat records, `sessionId` alone when given, as the server's own rows. */
export async function serverSessionRecords(
  call: PluginRuntimeRpc,
  sessionId?: string
): Promise<{ records: PluginAgentSessionRecordRow[]; truncated: boolean }> {
  const answer = recordListAnswer.parse(
    await call('handover.sessions', sessionId ? { sessionId } : {}, {
      timeoutMs: SERVER_LIST_TIMEOUT_MS
    })
  )
  return {
    records: answer.sessions.map((row) => ({
      ...row,
      workspaceKind: row.workspaceKind === 'folder' ? 'folder' : 'git-worktree'
    })),
    truncated: answer.truncated
  }
}

/** A server chat's list row, as `sessions.list` and `sessions.exportBundle` show it. */
export async function serverSessionRow(
  services: PluginHostServices,
  route: Extract<PluginHostRoute, { kind: 'server' }>,
  sessionId: string
): Promise<PluginSessionListRow | null> {
  const call = hostRpc(services, route)
  const [{ records }, facts] = await Promise.all([
    serverSessionRecords(call, sessionId),
    workspaceFacts(call)
  ])
  return records[0] ? serverRow(route.environmentId, listRow(records[0], facts)) : null
}

/** The chats of every paired server that answers now; the others are named unreachable. */
export async function listServerSessions(services: PluginHostServices): Promise<{
  rows: PluginSessionListRow[]
  truncated: boolean
  unreachableHosts: string[]
}> {
  const servers = services.pairedServers?.list() ?? []
  const unreachableHosts: string[] = []
  let truncated = false
  const rows = await Promise.all(
    servers.map(async (server) => {
      const hostId = toRuntimeExecutionHostId(server.id)
      if (!server.reachable) {
        unreachableHosts.push(hostId)
        return []
      }
      const call = hostRpc(services, { kind: 'server', environmentId: server.id, hostId })
      try {
        const [listed, facts] = await Promise.all([
          serverSessionRecords(call),
          workspaceFacts(call)
        ])
        truncated ||= listed.truncated
        return listed.records.flatMap(
          (record) => serverRow(server.id, listRow(record, facts)) ?? []
        )
      } catch {
        unreachableHosts.push(hostId)
        return []
      }
    })
  )
  return { rows: rows.flat(), truncated, unreachableHosts: unreachableHosts.sort() }
}
