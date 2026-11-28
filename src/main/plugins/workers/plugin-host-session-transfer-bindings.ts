import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import {
  PLUGIN_SESSION_BRIEF_MAX_CHARS,
  PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES
} from '../../../shared/plugins/workers/plugin-host-api-session-methods'
import { structuredAgentSessionMessageSendMutation } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionCreateFingerprint
} from '../../../shared/agent-session/lifecycle/structured-agent-session-mutation'
import { createStructuredAgentSessionId } from '../../../shared/agent-session/structured-agent-session-create'
import { LOCAL_EXECUTION_HOST_ID, normalizeExecutionHostId } from '../../../shared/execution-host'
import { isWslUncPath } from '../../../shared/wsl-paths'
import {
  exportClaudeHandoverTranscript,
  importClaudeHandoverTranscript,
  removeImportedClaudeTranscript
} from '../../claude/claude-handover-transcript-files'
import { ClaudeHandoverTranscriptError } from '../../claude/claude-handover-transcript'
import {
  ensurePluginSessionTransferDirectory,
  PluginSessionTransferPathError
} from '../plugin-session-transfer-files'
import {
  bind,
  type BoundPluginHostMethod,
  type PluginHostMethodContext
} from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import {
  listRow,
  sessionRpc,
  workspaceFacts,
  type PluginAgentSessionCatalog
} from './plugin-host-session-method-bindings'
import {
  listPluginWorkspaces,
  runtimeEffect,
  workspaceSelector
} from './plugin-host-workspace-method-bindings'

const api = PLUGIN_HOST_API

const refusalAnswer = z.object({ code: z.string(), message: z.string().optional() })
const fenceAnswer = z.object({
  page: z.object({ fence: z.number().optional() }).optional(),
  fence: z.number().optional()
})
const createAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.object({ sessionId: z.string() }) }),
  z.object({ ok: z.literal(false), refusal: refusalAnswer })
])
const sendAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.object({ queued: z.unknown().optional() }) }),
  z.object({ ok: z.literal(false), refusal: refusalAnswer })
])

/** A refusal the agent-session host answered, with its code in the message. */
function sessionRefusal(refusal: z.infer<typeof refusalAnswer>): PluginHostCallError {
  return new PluginHostCallError(
    refusal.code === 'agent_session_conflict' ? 'conflict' : 'action_failed',
    `${refusal.code}${refusal.message ? `: ${refusal.message}` : ''}`
  )
}

/** The chat's runtime fence as a client reads it: the newest history page carries it. */
async function sessionFence(
  services: PluginHostServices,
  sessionId: string,
  signal: AbortSignal | undefined
): Promise<number> {
  const answer = fenceAnswer.parse(
    await sessionRpc(services)(
      'agentSession.history',
      { sessionId, direction: 'tail', limit: 1 },
      signal ? { signal } : {}
    )
  )
  const fence = answer.page?.fence ?? answer.fence
  if (fence === undefined) {
    throw new PluginHostCallError('unavailable', 'this chat cannot take messages right now')
  }
  return fence
}

function catalog(services: PluginHostServices): PluginAgentSessionCatalog {
  if (!services.agentSessions) {
    throw new PluginHostCallError('unavailable', 'this Orca host keeps no agent chats')
  }
  return services.agentSessions
}

function transferDirectory(ctx: PluginHostMethodContext): string {
  if (!ctx.services.sessionTransferDirectory) {
    throw new PluginHostCallError('unavailable', 'this Orca host cannot transfer agent chats')
  }
  return ctx.services.sessionTransferDirectory(ctx.pluginId)
}

function isLocalHost(hostId: string | null | undefined): boolean {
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

/** The workspace `workspace.list` names by `workspaceId`, with whether this machine runs it. */
async function targetWorkspace(services: PluginHostServices, workspaceId: string) {
  const { workspaces } = await listPluginWorkspaces(services)
  const workspace = workspaces.find((entry) => entry.id === workspaceId)
  if (!workspace) {
    throw new PluginHostCallError('invalid_params', `workspace_not_found: ${workspaceId}`)
  }
  return {
    ...workspace,
    local: isLocalHost(workspace.hostId) && !isWslUncPath(workspace.path)
  }
}

function transferFailure(error: unknown): never {
  if (error instanceof PluginSessionTransferPathError) {
    throw new PluginHostCallError('invalid_params', `transcript_rejected: ${error.message}`)
  }
  if (error instanceof ClaudeHandoverTranscriptError) {
    throw new PluginHostCallError('invalid_params', `transcript_invalid: ${error.message}`)
  }
  throw error
}

export const PLUGIN_SESSION_TRANSFER_HANDLERS = {
  'sessions.send': bind(api['sessions.send'], async ({ sessionId, text }, ctx) => {
    const fence = await sessionFence(ctx.services, sessionId, ctx.scope.signal)
    const send = structuredAgentSessionMessageSendMutation({
      sessionId,
      clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
      expectedRuntimeFence: fence,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      // A plugin's message waits behind a running turn as a person's would.
      delivery: 'queue-if-active'
    })
    const answer = sendAnswer.parse(await runtimeEffect(ctx, 'agentSession.send', send))
    if (!answer.ok) {
      throw sessionRefusal(answer.refusal)
    }
    return {
      accepted: true as const,
      delivery: answer.value.queued === undefined ? ('sent' as const) : ('queued' as const)
    }
  }),
  'sessions.exportBundle': bind(api['sessions.exportBundle'], async (params, ctx) => {
    const sessions = catalog(ctx.services)
    const source = await sessions.transferSource(params.sessionId)
    if (!source) {
      throw new PluginHostCallError('invalid_params', `session_not_found: ${params.sessionId}`)
    }
    ctx.scope.assertActive()
    const [brief, facts, transcript] = await Promise.all([
      sessions.brief(params.sessionId),
      workspaceFacts(ctx.services),
      params.includeTranscript
        ? exportedTranscript(ctx, source)
        : { transcript: null, transcriptUnavailable: 'not_requested' as const }
    ])
    const row = listRow(source.row, facts)
    return {
      brief: brief.slice(0, PLUGIN_SESSION_BRIEF_MAX_CHARS),
      session: {
        agent: row.agent,
        title: row.title,
        executionHostId: row.executionHostId,
        ...(row.launchDirectory ? { launchDirectory: row.launchDirectory } : {}),
        ...(row.branch ? { branch: row.branch } : {}),
        ...(row.remoteUrl ? { remoteUrl: row.remoteUrl } : {}),
        ...('claudeCodeVersion' in transcript && transcript.claudeCodeVersion
          ? { claudeCodeVersion: transcript.claudeCodeVersion.slice(0, 64) }
          : {})
      },
      transcript: transcript.transcript,
      ...('transcriptUnavailable' in transcript
        ? { transcriptUnavailable: transcript.transcriptUnavailable }
        : {})
    }
  }),
  'sessions.transferDirectory': bind(api['sessions.transferDirectory'], async (_params, ctx) => ({
    path: await ensurePluginSessionTransferDirectory(transferDirectory(ctx))
  })),
  'sessions.importAndOpen': bind(api['sessions.importAndOpen'], async (params, ctx) => {
    const target = await targetWorkspace(ctx.services, params.workspaceId)
    let imported: { providerSessionId: string; path: string } | null = null
    if (params.transcriptPath) {
      if (!target.local) {
        throw new PluginHostCallError(
          'unavailable',
          'remote_target: a transcript imports into a workspace on this machine only; open a fresh chat with the brief instead'
        )
      }
      const accountHomePath = await catalog(ctx.services).claudeAccountHome()
      ctx.scope.assertActive()
      imported = await importClaudeHandoverTranscript({
        transferDirectory: transferDirectory(ctx),
        transcriptPath: params.transcriptPath,
        // The schema requires both alongside a transcript.
        sourceSessionId: params.sourceSessionId ?? '',
        sourceCwd: params.sourceCwd ?? '',
        accountHomePath,
        cwd: target.path,
        maxBytes: PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES
      }).catch(transferFailure)
    }
    const agent = imported ? 'claude' : (params.agent ?? 'claude')
    const sessionId = createStructuredAgentSessionId(agent, randomUUID)
    const worktree = workspaceSelector(params.workspaceId)
    const resumeFrom = imported ? { providerSessionId: imported.providerSessionId } : undefined
    // A throw past this point may follow a created chat, so only a refusal removes the import.
    const created = createAnswer.parse(
      await runtimeEffect(ctx, 'agentSession.create', {
        envelope: {
          sessionId,
          clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
          expectedRuntimeFence: null,
          payloadFingerprint: structuredAgentSessionCreateFingerprint({
            sessionId,
            worktree,
            agent,
            ...(resumeFrom ? { resumeFrom } : {})
          })
        },
        worktree,
        agent,
        ...(resumeFrom ? { resumeFrom } : {})
      })
    )
    if (!created.ok) {
      if (imported) {
        await removeImportedClaudeTranscript(imported.path)
      }
      throw sessionRefusal(created.refusal)
    }
    const opened = created.value.sessionId
    if (params.title) {
      await runtimeEffect(ctx, 'agentSession.rename', {
        sessionId: opened,
        name: params.title
      }).catch((error: unknown) =>
        ctx.scope.log?.(
          `sessions.importAndOpen: could not name ${opened}: ${error instanceof Error ? error.message : String(error)}`
        )
      )
    }
    // Never sent: the brief waits in the composer for the person to read, change and send.
    const draftPlaced =
      params.brief.trim().length > 0 && ctx.services.renderer
        ? await ctx.services.renderer.placeChatDraft(opened, params.brief).then(
            () => true,
            () => false
          )
        : false
    return {
      sessionId: opened,
      resumed: imported !== null,
      draftPlaced,
      ...(draftPlaced || !params.brief ? {} : { brief: params.brief })
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
