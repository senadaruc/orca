import { z } from 'zod'
import { PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES } from '../../../shared/plugins/workers/plugin-host-api-session-methods'
import { LOCAL_EXECUTION_HOST_ID, normalizeExecutionHostId } from '../../../shared/execution-host'
import { exportClaudeHandoverTranscript } from '../../claude/claude-handover-transcript-files'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import { sessionRpc, type PluginAgentSessionCatalog } from './plugin-host-session-method-bindings'
import { listRow, serverSessionRow, workspaceFacts } from './plugin-host-session-rows'
import { hostRpc, type PluginHostRoute } from './plugin-host-server-routing'
import { exportServerTranscript } from './plugin-host-server-transcripts'

const briefAnswer = z.object({ brief: z.string() })

export function catalog(services: PluginHostServices): PluginAgentSessionCatalog {
  if (!services.agentSessions) {
    throw new PluginHostCallError('unavailable', 'this Orca host keeps no agent chats')
  }
  return services.agentSessions
}

export function transferDirectory(ctx: PluginHostMethodContext): string {
  if (!ctx.services.sessionTransferDirectory) {
    throw new PluginHostCallError('unavailable', 'this Orca host cannot transfer agent chats')
  }
  return ctx.services.sessionTransferDirectory(ctx.pluginId)
}

export function isLocalHost(hostId: string | null | undefined): boolean {
  return (
    (hostId ? normalizeExecutionHostId(hostId) : LOCAL_EXECUTION_HOST_ID) ===
    LOCAL_EXECUTION_HOST_ID
  )
}

async function exportedTranscript(
  ctx: PluginHostMethodContext,
  source: NonNullable<Awaited<ReturnType<PluginAgentSessionCatalog['transferSource']>>>
) {
  const { row } = source
  if (row.agent !== 'claude') {
    return { transcript: null, transcriptUnavailable: 'not_claude' as const }
  }
  // Why: only this machine's transcripts are readable here; SSH and WSL ones live elsewhere.
  if (!isLocalHost(row.executionHostId) || row.wslDistro !== null) {
    return { transcript: null, transcriptUnavailable: 'remote_host' as const }
  }
  if (!source.providerSessionId || !source.accountHomePath) {
    return { transcript: null, transcriptUnavailable: 'not_found' as const }
  }
  const exported = await exportClaudeHandoverTranscript({
    accountHomePath: source.accountHomePath,
    providerSessionId: source.providerSessionId,
    ...(row.launchDirectory ? { launchDirectory: row.launchDirectory } : {}),
    transferDirectory: transferDirectory(ctx),
    maxBytes: PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES,
    ...(ctx.scope.signal ? { signal: ctx.scope.signal } : {})
  })
  if (!exported.ok) {
    return { transcript: null, transcriptUnavailable: exported.reason }
  }
  return {
    transcript: {
      path: exported.path,
      bytes: exported.bytes,
      sourceSessionId: source.providerSessionId,
      sourceCwd: exported.sourceCwd
    },
    ...(exported.version ? { claudeCodeVersion: exported.version } : {})
  }
}

type ExportedTranscript = Awaited<ReturnType<typeof exportedTranscript>>

/** What an export reads of a chat on this machine. */
export async function localExportSubject(ctx: PluginHostMethodContext, sessionId: string) {
  const sessions = catalog(ctx.services)
  const source = await sessions.transferSource(sessionId)
  if (!source) {
    throw new PluginHostCallError('invalid_params', `session_not_found: ${sessionId}`)
  }
  return {
    row: async () => listRow(source.row, await workspaceFacts(sessionRpc(ctx.services))),
    brief: () => sessions.brief(sessionId),
    transcript: () => exportedTranscript(ctx, source)
  }
}

/** What an export reads of a chat a paired server keeps; its transcript is sanitised here. */
export async function serverExportSubject(
  ctx: PluginHostMethodContext,
  route: Extract<PluginHostRoute, { kind: 'server' }>,
  sessionId: string,
  pluginSessionId: string
) {
  const row = await serverSessionRow(ctx.services, route, sessionId)
  if (!row) {
    throw new PluginHostCallError('invalid_params', `session_not_found: ${pluginSessionId}`)
  }
  const call = hostRpc(ctx.services, route)
  return {
    row: async () => row,
    brief: async () => briefAnswer.parse(await call('handover.brief', { sessionId })).brief,
    transcript: async (): Promise<ExportedTranscript> => {
      if (row.agent !== 'claude') {
        return { transcript: null, transcriptUnavailable: 'not_claude' as const }
      }
      // The server's own WSL projects keep their transcripts inside a distro it reads by path.
      if (row.wslDistro !== null) {
        return { transcript: null, transcriptUnavailable: 'remote_host' as const }
      }
      const exported = await exportServerTranscript({
        call,
        sessionId,
        ...(row.launchDirectory ? { launchDirectory: row.launchDirectory } : {}),
        transferDirectory: transferDirectory(ctx),
        ...(ctx.scope.signal ? { signal: ctx.scope.signal } : {})
      })
      if (!exported.ok) {
        return { transcript: null, transcriptUnavailable: exported.reason }
      }
      return {
        transcript: {
          path: exported.path,
          bytes: exported.bytes,
          sourceSessionId: exported.sourceSessionId,
          sourceCwd: exported.sourceCwd
        },
        ...(exported.version ? { claudeCodeVersion: exported.version } : {})
      }
    }
  }
}
