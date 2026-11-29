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
import { shortenedAgentJournalItem } from '../../native-chat/agent-session-wire/publication/history/agent-session-item-wire-form'
import { oversizedHistoryItem } from '../../native-chat/agent-session-wire/publication/history/agent-session-history-page-bounds'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import type { PluginRuntimeRpc } from './plugin-host-workspace-method-bindings'
import { hostRpc, routePluginSession } from './plugin-host-server-routing'
import { listRow, listServerSessions, workspaceFacts } from './plugin-host-session-rows'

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

async function readHistoryPage(
  call: PluginRuntimeRpc,
  signal: AbortSignal | undefined,
  request: {
    sessionId: string
    direction: AgentSessionHistoryDirection
    cursor?: { epoch: string; sequence: number }
    limit: number
  }
): Promise<SessionPage> {
  const answer = historyAnswer.parse(
    await call('agentSession.history', request, signal ? { signal } : {})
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
    const [records, facts, servers] = await Promise.all([
      services.agentSessions.list(),
      workspaceFacts(sessionRpc(services)),
      listServerSessions(services)
    ])
    const rows = [
      // The same id `workspace.list` gives the worktree, so a plugin can match the two.
      ...records.map((record) => ({
        ...listRow(record, facts),
        workspaceId: facts.workspaceId(record)
      })),
      ...servers.rows
    ]
    const newestFirst = rows.sort((a, b) => b.updatedAt - a.updatedAt)
    const sessions: ReturnType<typeof listRow>[] = []
    let bytes = ENVELOPE_BYTES
    for (const row of newestFirst.slice(0, PLUGIN_SESSION_LIST_LIMIT)) {
      bytes += jsonBytes(row) + 1
      if (bytes > PLUGIN_SESSION_ANSWER_MAX_BYTES) {
        break
      }
      sessions.push(row)
    }
    return {
      sessions,
      truncated: servers.truncated || sessions.length < rows.length,
      ...(servers.unreachableHosts.length > 0 ? { unreachableHosts: servers.unreachableHosts } : {})
    }
  }),
  'sessions.read': bind(api['sessions.read'], async (params, { services, scope }) => {
    const direction = params.direction ?? (params.cursor ? 'after' : 'tail')
    let limit = params.limit ?? AGENT_SESSION_HISTORY_DEFAULT_LIMIT
    const target = routePluginSession(params.sessionId)
    const call = hostRpc(services, target.route)
    for (;;) {
      const read = await readHistoryPage(call, scope.signal, {
        sessionId: target.sessionId,
        direction,
        ...(params.cursor ? { cursor: params.cursor } : {}),
        limit
      })
      // The page names the chat as the plugin does, whichever host keeps it.
      const page = { ...read, sessionId: params.sessionId }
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
