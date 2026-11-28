import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import {
  PLUGIN_SESSION_BRIEF_MAX_CHARS,
  PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES
} from '../../../shared/plugins/workers/plugin-host-api-session-methods'
import { sessionRefusal, sessionRefusalAnswer } from './plugin-host-session-send-bindings'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionCreateFingerprint
} from '../../../shared/agent-session/lifecycle/structured-agent-session-mutation'
import { createStructuredAgentSessionId } from '../../../shared/agent-session/structured-agent-session-create'
import { isWslUncPath } from '../../../shared/wsl-paths'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  importClaudeHandoverTranscript,
  removeImportedClaudeTranscript,
  rewriteReceivedClaudeTranscript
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
  catalog,
  isLocalHost,
  localExportSubject,
  serverExportSubject,
  transferDirectory
} from './plugin-host-session-export-subjects'
import {
  hostEffect,
  listPluginWorkspaces,
  type PluginRuntimeRpc
} from './plugin-host-workspace-method-bindings'
import {
  hostRpc,
  pluginServerSessionId,
  routePluginSession,
  routePluginWorkspace
} from './plugin-host-server-routing'
import { discardServerTranscript, uploadServerTranscript } from './plugin-host-server-transcripts'

const api = PLUGIN_HOST_API

const createAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.object({ sessionId: z.string() }) }),
  z.object({ ok: z.literal(false), refusal: sessionRefusalAnswer })
])
const createSupportAnswer = z.object({
  seedOptions: z.record(z.string(), z.string()).optional()
})
/**
 * The permission mode a resumed handover starts in: the receiver's own default for new chats,
 * and Ask when that default leaves the mode to Claude, which could take it from the session.
 */
async function receiverPermissionMode(call: PluginRuntimeRpc, worktree: string): Promise<string> {
  const support = createSupportAnswer.safeParse(
    await call('agentSession.createSupport', { worktree, agent: 'claude' }).catch(() => null)
  )
  const seeded = support.data?.seedOptions?.[AGENT_CHAT_PERMISSION_MODE_OPTION_ID]
  return seeded && seeded !== 'own' ? seeded : 'ask'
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

/**
 * Writes a received transcript where Claude resumes it for `target`: on this machine under its
 * Claude account home, or on the paired server that owns the workspace under that server's.
 * Either way the host derives the destination; `discard` removes it again.
 */
async function importTranscript(
  ctx: PluginHostMethodContext,
  params: { transcriptPath: string; sourceSessionId: string; sourceCwd: string },
  target: Awaited<ReturnType<typeof targetWorkspace>>,
  routed: ReturnType<typeof routePluginWorkspace>
): Promise<{ providerSessionId: string; discard: () => Promise<void> }> {
  const received = {
    transferDirectory: transferDirectory(ctx),
    transcriptPath: params.transcriptPath,
    sourceSessionId: params.sourceSessionId,
    sourceCwd: params.sourceCwd,
    cwd: target.path,
    maxBytes: PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES
  }
  if (routed.route.kind === 'local') {
    if (!target.local) {
      throw new PluginHostCallError(
        'unavailable',
        'remote_target: this workspace runs on a host that keeps no transcript Orca can write (WSL or an unmanaged SSH target); open a fresh chat with the brief instead'
      )
    }
    const accountHomePath = await catalog(ctx.services).claudeAccountHome()
    ctx.scope.assertActive()
    const imported = await importClaudeHandoverTranscript({ ...received, accountHomePath }).catch(
      transferFailure
    )
    return {
      providerSessionId: imported.providerSessionId,
      discard: () => removeImportedClaudeTranscript(imported.path)
    }
  }
  const { providerSessionId, text } =
    await rewriteReceivedClaudeTranscript(received).catch(transferFailure)
  const call = hostRpc(ctx.services, routed.route)
  const upload = { call, worktree: routed.selector, providerSessionId }
  ctx.scope.assertActive()
  await uploadServerTranscript({
    ...upload,
    text,
    ...(ctx.scope.signal ? { signal: ctx.scope.signal } : {})
  })
  return { providerSessionId, discard: () => discardServerTranscript(upload) }
}

export const PLUGIN_SESSION_TRANSFER_HANDLERS = {
  'sessions.exportBundle': bind(api['sessions.exportBundle'], async (params, ctx) => {
    const routed = routePluginSession(params.sessionId)
    const subject =
      routed.route.kind === 'server'
        ? await serverExportSubject(ctx, routed.route, routed.sessionId, params.sessionId)
        : await localExportSubject(ctx, params.sessionId)
    ctx.scope.assertActive()
    const [brief, row, transcript] = await Promise.all([
      subject.brief(),
      subject.row(),
      params.includeTranscript
        ? subject.transcript()
        : { transcript: null, transcriptUnavailable: 'not_requested' as const }
    ])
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
    const routed = routePluginWorkspace(params.workspaceId)
    const call = hostRpc(ctx.services, routed.route)
    const imported = params.transcriptPath
      ? await importTranscript(
          ctx,
          {
            transcriptPath: params.transcriptPath,
            // The schema requires both alongside a transcript.
            sourceSessionId: params.sourceSessionId ?? '',
            sourceCwd: params.sourceCwd ?? ''
          },
          target,
          routed
        )
      : null
    const agent = imported ? 'claude' : (params.agent ?? 'claude')
    const sessionId = createStructuredAgentSessionId(agent, randomUUID)
    const worktree = routed.selector
    const resumeFrom = imported ? { providerSessionId: imported.providerSessionId } : undefined
    const options = imported
      ? { [AGENT_CHAT_PERMISSION_MODE_OPTION_ID]: await receiverPermissionMode(call, worktree) }
      : undefined
    // A throw past this point may follow a created chat, so only a refusal removes the import.
    const created = createAnswer.parse(
      await hostEffect(ctx, call, 'agentSession.create', {
        envelope: {
          sessionId,
          clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
          expectedRuntimeFence: null,
          payloadFingerprint: structuredAgentSessionCreateFingerprint({
            sessionId,
            worktree,
            agent,
            ...(resumeFrom ? { resumeFrom } : {}),
            ...(options ? { options } : {})
          })
        },
        worktree,
        agent,
        ...(resumeFrom ? { resumeFrom } : {}),
        ...(options ? { options } : {})
      })
    )
    if (!created.ok) {
      await imported
        ?.discard()
        .catch((error: unknown) =>
          ctx.scope.log?.(
            `sessions.importAndOpen: could not remove the refused transcript: ${error instanceof Error ? error.message : String(error)}`
          )
        )
      throw sessionRefusal(created.refusal)
    }
    const opened = created.value.sessionId
    if (params.title) {
      await hostEffect(ctx, call, 'agentSession.rename', {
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
      sessionId:
        routed.route.kind === 'server'
          ? pluginServerSessionId(routed.route.environmentId, opened)
          : opened,
      resumed: imported !== null,
      draftPlaced,
      ...(draftPlaced || !params.brief ? {} : { brief: params.brief })
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
