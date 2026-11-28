import { defineMethod } from '../../../core'
import {
  HandoverBrief,
  HandoverDiscardTranscript,
  HandoverReadTranscript,
  HandoverSessions,
  HandoverWriteTranscript
} from '../../../../../../shared/rpc-contract/handover-params'
import { PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES } from '../../../../../../shared/plugins/workers/plugin-host-api-session-methods'
import {
  isNativeLocalLocation,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../../../shared/execution-host'
import { isWslUncPath } from '../../../../../../shared/wsl-paths'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { pluginAgentSessionCatalog } from '../../../../../plugins/plugin-agent-session-catalog'
import {
  claudeHandoverRawReadLimit,
  claudeHandoverTranscriptDestination,
  locateClaudeHandoverTranscript
} from '../../../../../claude/claude-handover-transcript-files'
import {
  discardClaudeTranscript,
  readClaudeTranscriptChunk,
  writeClaudeTranscriptChunk
} from '../../../../../claude/claude-handover-transcript-chunks'

// Newest first; a paired desktop lists at most this many chats per server.
const HANDOVER_SESSION_LIMIT = 500

/** Where a received transcript for this worktree lands on this host; never a path a caller names. */
async function receivedTranscriptDestination(
  runtime: OrcaRuntimeService,
  worktree: string,
  providerSessionId: string
): Promise<string> {
  const target = await runtime.resolveRuntimeFileTarget(worktree)
  if (target.executionHostId !== LOCAL_EXECUTION_HOST_ID || isWslUncPath(target.worktree.path)) {
    throw new Error('remote_target: this host keeps no transcripts for that workspace')
  }
  const home = await pluginAgentSessionCatalog(runtime).claudeAccountHome()
  return claudeHandoverTranscriptDestination(home, target.worktree.path, providerSessionId)
}

/**
 * What a paired desktop's plugin host needs to hand a chat on this host over: its records, its
 * brief, and its Claude transcript read or written in chunks. Paths are always this host's own.
 */
export const HANDOVER_METHODS = [
  defineMethod({
    name: 'handover.sessions',
    permission: 'workspace',
    params: HandoverSessions,
    handler: async (params, { runtime }) => {
      const catalog = pluginAgentSessionCatalog(runtime)
      if (params.sessionId) {
        const source = await catalog.transferSource(params.sessionId)
        return { sessions: source ? [source.row] : [], truncated: false }
      }
      const rows = [...(await catalog.list())].sort((a, b) => b.updatedAt - a.updatedAt)
      return {
        sessions: rows.slice(0, HANDOVER_SESSION_LIMIT),
        truncated: rows.length > HANDOVER_SESSION_LIMIT
      }
    }
  }),
  defineMethod({
    name: 'handover.brief',
    permission: 'workspace',
    params: HandoverBrief,
    handler: async (params, { runtime }) => ({
      brief: await pluginAgentSessionCatalog(runtime).brief(params.sessionId)
    })
  }),
  defineMethod({
    name: 'handover.readTranscript',
    permission: 'workspace',
    params: HandoverReadTranscript,
    handler: async (params, { runtime, signal }) => {
      const source = await pluginAgentSessionCatalog(runtime).transferSource(params.sessionId)
      if (!source) {
        return { ok: false as const, reason: 'not_found' as const }
      }
      if (source.row.agent !== 'claude') {
        return { ok: false as const, reason: 'not_claude' as const }
      }
      if (!isNativeLocalLocation(source.row)) {
        return { ok: false as const, reason: 'remote_host' as const }
      }
      if (!source.providerSessionId || !source.accountHomePath) {
        return { ok: false as const, reason: 'not_found' as const }
      }
      const located = await locateClaudeHandoverTranscript({
        accountHomePath: source.accountHomePath,
        providerSessionId: source.providerSessionId,
        ...(source.row.launchDirectory ? { launchDirectory: source.row.launchDirectory } : {}),
        ...(signal ? { signal } : {})
      })
      if (!located.ok) {
        return { ok: false as const, reason: located.reason }
      }
      const chunk = await readClaudeTranscriptChunk(located.path, params.offset, params.length)
      if (chunk.size > claudeHandoverRawReadLimit(PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES)) {
        return { ok: false as const, reason: 'too_large' as const }
      }
      return {
        ok: true as const,
        size: chunk.size,
        chunk: chunk.bytes.toString('base64'),
        providerSessionId: source.providerSessionId
      }
    }
  }),
  defineMethod({
    name: 'handover.writeTranscript',
    permission: 'workspace',
    params: HandoverWriteTranscript,
    handler: async (params, { runtime }) => {
      const destination = await receivedTranscriptDestination(
        runtime,
        params.worktree,
        params.providerSessionId
      )
      return writeClaudeTranscriptChunk({
        destination,
        offset: params.offset,
        bytes: Buffer.from(params.chunk, 'base64'),
        final: params.final,
        maxBytes: PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES
      })
    }
  }),
  defineMethod({
    name: 'handover.discardTranscript',
    permission: 'workspace',
    params: HandoverDiscardTranscript,
    handler: async (params, { runtime }) => {
      await discardClaudeTranscript(
        await receivedTranscriptDestination(runtime, params.worktree, params.providerSessionId)
      )
      return { ok: true as const }
    }
  })
]
