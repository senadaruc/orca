import { z } from 'zod'
import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import {
  PLUGIN_SESSION_ANSWER_MAX_BYTES,
  PLUGIN_SESSION_LIST_LIMIT
} from '../../../shared/plugins/workers/plugin-host-api-session-methods'
import {
  AGENT_SESSION_HISTORY_DEFAULT_LIMIT,
  AGENT_SESSION_HISTORY_DIRECTIONS,
  type AgentSessionHistoryDirection
} from '../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionWorkspaceKind } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host'
import { getRepoIdFromWorktreeId, worktreeIdentityKey } from '../../../shared/worktree/id'
import { shortenedAgentJournalItem } from '../../native-chat/agent-session-wire/publication/history/agent-session-item-wire-form'
import { oversizedHistoryItem } from '../../native-chat/agent-session-wire/publication/history/agent-session-history-page-bounds'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import { pluginGitRemoteUrl } from './plugin-git-remote-url'
import type { PluginRuntimeRpc } from './plugin-host-workspace-method-bindings'

/** One chat record as the host's journal keeps it; never its account home or launch env. */
export type PluginAgentSessionRecordRow = {
  sessionId: string
  agent: string
  title: string | null
  status: 'working' | 'attention' | 'idle' | null
  executionHostId: string
  wslDistro: string | null
  workspaceId: string
  workspaceKind: AgentSessionWorkspaceKind
  launchDirectory?: string
  createdAt: number
  updatedAt: number
}

/** What a handover reads of one chat, host-side only: the plugin never sees the account home. */
export type PluginAgentSessionTransferSource = {
  row: PluginAgentSessionRecordRow
  /** The agent's own conversation id (Claude's session id); null before the chat started. */
  providerSessionId: string | null
  accountHomePath: string | null
}

export type PluginAgentSessionCatalog = {
  list(): Promise<readonly PluginAgentSessionRecordRow[]>
  transferSource(sessionId: string): Promise<PluginAgentSessionTransferSource | null>
  /** Orca's hand-off excerpt of the chat, from its journal. */
  brief(sessionId: string): Promise<string>
  /** Where a new Claude chat on this host keeps its transcripts. */
  claudeAccountHome(): Promise<string>
}

const api = PLUGIN_HOST_API
const TITLE_MAX = 512
// Room for the page fields around the items.
const ENVELOPE_BYTES = 16 * 1024

const cursorAnswer = z.object({ epoch: z.string(), sequence: z.number() })
const journalItemAnswer = z.custom<AgentJournalRenderItem>(
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    'itemId' in value &&
    typeof value.itemId === 'string' &&
    'sequence' in value &&
    typeof value.sequence === 'number'
)
const historyAnswer = z.object({
  ok: z.boolean(),
  reset: z.string().optional(),
  page: z.object({
    sessionId: z.string(),
    direction: z.enum(AGENT_SESSION_HISTORY_DIRECTIONS),
    items: z.array(journalItemAnswer),
    removedItemIds: z.array(z.string()),
    window: z.object({ nextCursor: cursorAnswer }),
    liveCursor: cursorAnswer.optional(),
    hasOlder: z.boolean(),
    hasNewer: z.boolean()
  })
})
const worktreeListAnswer = z.object({
  worktrees: z.array(
    z.object({ id: z.string(), branch: z.string().optional(), hostId: z.string().optional() })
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

type SessionPage = {
  sessionId: string
  direction: AgentSessionHistoryDirection
  items: AgentJournalRenderItem[]
  removedItemIds: string[]
  nextCursor: { epoch: string; sequence: number }
  liveCursor?: { epoch: string; sequence: number }
  hasOlder: boolean
  hasNewer: boolean
  reset?: string
  shortened: boolean
}

export function sessionRpc(services: PluginHostServices): PluginRuntimeRpc {
  if (!services.runtimeRpc) {
    throw new PluginHostCallError('unavailable', 'this Orca host cannot read agent chats')
  }
  return services.runtimeRpc
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function branchName(branch: string | undefined): string | undefined {
  return branch?.replace(/^refs\/heads\//, '') || undefined
}

function hostOf(hostId: string | null | undefined): string {
  return hostId || LOCAL_EXECUTION_HOST_ID
}

/** Branches and remotes from the lists `workspace.list` reads; a failed lookup leaves them out. */
export async function workspaceFacts(services: PluginHostServices): Promise<{
  branch: (row: PluginAgentSessionRecordRow) => string | undefined
  remoteUrl: (row: PluginAgentSessionRecordRow) => string | undefined
}> {
  const call = sessionRpc(services)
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
        : undefined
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

async function readHistoryPage(
  services: PluginHostServices,
  signal: AbortSignal | undefined,
  request: {
    sessionId: string
    direction: AgentSessionHistoryDirection
    cursor?: { epoch: string; sequence: number }
    limit: number
  }
): Promise<SessionPage> {
  const answer = historyAnswer.parse(
    await sessionRpc(services)('agentSession.history', request, signal ? { signal } : {})
  )
  const { page } = answer
  return {
    sessionId: page.sessionId,
    direction: page.direction,
    items: page.items,
    removedItemIds: page.removedItemIds,
    nextCursor: page.window.nextCursor,
    ...(page.liveCursor ? { liveCursor: page.liveCursor } : {}),
    hasOlder: page.hasOlder,
    hasNewer: page.hasNewer,
    ...(answer.ok ? {} : { reset: answer.reset ?? 'reset' }),
    shortened: false
  }
}

/** Cut every item to an equal share of what is left; the last resort for one row too large. */
function shortenItems(page: SessionPage): SessionPage {
  const room = PLUGIN_SESSION_ANSWER_MAX_BYTES - ENVELOPE_BYTES - jsonBytes(page.removedItemIds)
  const share = Math.max(1024, Math.floor(room / Math.max(1, page.items.length)))
  const items = page.items.map(
    (item) => shortenedAgentJournalItem(item, share) ?? oversizedHistoryItem(item)
  )
  return { ...page, items, shortened: true }
}

/**
 * A tail or before page keeps its newest rows that fit: whole rows only, since the next `before`
 * read starts below the oldest kept row's sequence.
 */
function keepNewestRows(page: SessionPage): SessionPage {
  const sizes = page.items.map(jsonBytes)
  let total = sizes.reduce((sum, size) => sum + size, 0) + ENVELOPE_BYTES
  let start = 0
  while (total > PLUGIN_SESSION_ANSWER_MAX_BYTES && start < page.items.length) {
    const sequence = page.items[start].sequence
    let end = start
    while (end < page.items.length && page.items[end].sequence === sequence) {
      end += 1
    }
    if (end === page.items.length) {
      break
    }
    for (let index = start; index < end; index += 1) {
      total -= sizes[index]
    }
    start = end
  }
  if (start === 0) {
    return total > PLUGIN_SESSION_ANSWER_MAX_BYTES ? shortenItems(page) : page
  }
  const items = page.items.slice(start)
  const kept: SessionPage = {
    ...page,
    items,
    hasOlder: true,
    nextCursor: { epoch: page.nextCursor.epoch, sequence: items[0].sequence }
  }
  return total > PLUGIN_SESSION_ANSWER_MAX_BYTES ? shortenItems(kept) : kept
}

export const PLUGIN_SESSION_METHOD_HANDLERS = {
  'sessions.list': bind(api['sessions.list'], async (_params, { services }) => {
    if (!services.agentSessions) {
      throw new PluginHostCallError('unavailable', 'this Orca host keeps no agent chats')
    }
    const [records, facts] = await Promise.all([
      services.agentSessions.list(),
      workspaceFacts(services)
    ])
    const newestFirst = [...records].sort((a, b) => b.updatedAt - a.updatedAt)
    const sessions: ReturnType<typeof listRow>[] = []
    let bytes = ENVELOPE_BYTES
    for (const record of newestFirst.slice(0, PLUGIN_SESSION_LIST_LIMIT)) {
      const row = listRow(record, facts)
      bytes += jsonBytes(row) + 1
      if (bytes > PLUGIN_SESSION_ANSWER_MAX_BYTES) {
        break
      }
      sessions.push(row)
    }
    return { sessions, truncated: sessions.length < records.length }
  }),
  'sessions.read': bind(api['sessions.read'], async (params, { services, scope }) => {
    const direction = params.direction ?? (params.cursor ? 'after' : 'tail')
    let limit = params.limit ?? AGENT_SESSION_HISTORY_DEFAULT_LIMIT
    for (;;) {
      const page = await readHistoryPage(services, scope.signal, {
        sessionId: params.sessionId,
        direction,
        ...(params.cursor ? { cursor: params.cursor } : {}),
        limit
      })
      if (jsonBytes(page) <= PLUGIN_SESSION_ANSWER_MAX_BYTES) {
        return page
      }
      // A reset answers a tail whatever the limit; an `after` page must shrink by rows, since
      // its items are revisions that rows of any age touched.
      if (page.reset !== undefined || direction !== 'after') {
        return keepNewestRows(page)
      }
      if (limit === 1) {
        return shortenItems(page)
      }
      limit = Math.ceil(limit / 2)
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
