import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { AgentSessionConversationView } from '../../shared/agent-session/lifecycle/agent-session-conversation-view'
import { agentSessionAccountHomePath } from '../../shared/agent-session/lifecycle/agent-session-account-home'
import { agentSessionCurrentContextRows } from '../../shared/agent-session/agent-session-context-clear'
import { buildAgentSessionHandoffContext } from '../../shared/agent-session-handoff-context'
import { projectStructuredAgentSessionMessages } from '../../shared/agent-session/view/structured-agent-session-message-projection'
import { projectSavedChatContextItems } from '../native-chat/agent-session-saved-prompt-text'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type {
  PluginAgentSessionCatalog,
  PluginAgentSessionRecordRow
} from './workers/plugin-host-session-method-bindings'

type CatalogRuntime = Pick<
  OrcaRuntimeService,
  | 'openAgentSessionRecordStore'
  | 'ensureStructuredAgentSessionHost'
  | 'resolveStructuredAgentAccountHome'
>

function recordRow(record: AgentSessionConversationView): PluginAgentSessionRecordRow {
  const summary = getStructuredAgentSessionHost()?.readStatusSummary(record.sessionId)
  return {
    sessionId: record.sessionId,
    agent: record.provider,
    title: record.conversationName ?? summary?.conversationName ?? null,
    // Without a published projection nothing runs it here; a chat with a turn rests idle.
    status: summary?.status ?? (record.lastTurn ? 'idle' : null),
    executionHostId: record.location.executionHostId,
    wslDistro: record.location.wslDistro,
    workspaceId: record.location.workspaceId,
    workspaceKind: record.location.workspaceKind,
    ...(record.launchDirectory ? { launchDirectory: record.launchDirectory } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  }
}

async function recordStore(runtime: CatalogRuntime) {
  return (
    getStructuredAgentSessionHost()?.deps.store ?? (await runtime.openAgentSessionRecordStore())
  )
}

/**
 * Every chat record this host's journal keeps, projected for `sessions.list`. Reads the record
 * store the chat host uses without building that host; status comes from the host when it runs.
 */
export async function readPluginAgentSessionRecords(
  runtime: CatalogRuntime
): Promise<PluginAgentSessionRecordRow[]> {
  return (await recordStore(runtime)).listConversations().map(recordRow)
}

/** Orca's hand-off excerpt of one chat, from its journal, whatever host ran it. */
async function readHandoffBrief(runtime: CatalogRuntime, sessionId: string): Promise<string> {
  await runtime.ensureStructuredAgentSessionHost()
  const host = getStructuredAgentSessionHost()
  if (!host) {
    throw new Error('this Orca host keeps no agent chats')
  }
  const snapshot = await host.journalCurrentRead(sessionId)
  const context = agentSessionCurrentContextRows(snapshot.items, snapshot.submissions)
  return buildAgentSessionHandoffContext(
    projectStructuredAgentSessionMessages(
      context.items,
      [],
      context.submissions,
      projectSavedChatContextItems
    )
  )
}

export function pluginAgentSessionCatalog(runtime: CatalogRuntime): PluginAgentSessionCatalog {
  return {
    list: () => readPluginAgentSessionRecords(runtime),
    transferSource: async (sessionId) => {
      const record = (await recordStore(runtime)).getConversation(sessionId)
      if (!record) {
        return null
      }
      return {
        row: recordRow(record),
        providerSessionId: record.providerHandleChain.at(-1)?.handle.nativeId ?? null,
        accountHomePath: agentSessionAccountHomePath(record.accountHome)
      }
    },
    brief: (sessionId) => readHandoffBrief(runtime, sessionId),
    claudeAccountHome: async () => {
      const path = agentSessionAccountHomePath(
        await runtime.resolveStructuredAgentAccountHome('claude')
      )
      if (!path) {
        throw new Error('Claude has no account home on this host')
      }
      return path
    }
  }
}
