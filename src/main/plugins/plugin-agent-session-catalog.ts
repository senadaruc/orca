import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PluginAgentSessionRecordRow } from './workers/plugin-host-session-method-bindings'

/**
 * Every chat record this host's journal keeps, projected for `sessions.list`. Reads the record
 * store the chat host uses without building that host; status comes from the host when it runs.
 */
export async function readPluginAgentSessionRecords(
  runtime: Pick<OrcaRuntimeService, 'openAgentSessionRecordStore'>
): Promise<PluginAgentSessionRecordRow[]> {
  const host = getStructuredAgentSessionHost()
  const store = host?.deps.store ?? (await runtime.openAgentSessionRecordStore())
  return store.listConversations().map((record) => {
    const summary = host?.readStatusSummary(record.sessionId)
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
  })
}
