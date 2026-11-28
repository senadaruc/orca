import { z } from 'zod'
import { PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES } from '../../../shared/plugins/workers/plugin-host-api-session-methods'
import { HANDOVER_TRANSCRIPT_CHUNK_BYTES } from '../../../shared/rpc-contract/handover-params'
import {
  claudeHandoverRawReadLimit,
  finishClaudeHandoverExport
} from '../../claude/claude-handover-transcript-files'
import type { PluginRuntimeRpc } from './plugin-host-workspace-method-bindings'

// One chunk's round trip; a transcript of 25 MiB takes about fifty.
const CHUNK_CALL_TIMEOUT_MS = 30_000

// Why a server read no transcript, as `sessions.exportBundle` reports it.
const SERVER_UNAVAILABLE = [
  'not_claude',
  'remote_host',
  'not_found',
  'too_large',
  'unreadable'
] as const

const readAnswer = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    size: z.number().int().min(0),
    chunk: z.string(),
    providerSessionId: z.string()
  }),
  z.object({ ok: z.literal(false), reason: z.enum(SERVER_UNAVAILABLE) })
])

type Unavailable = (typeof SERVER_UNAVAILABLE)[number]

/**
 * A server chat's Claude transcript, read in chunks up to the size it had when the first chunk
 * was read, then sanitised here exactly as a local one is and written to the plugin's local
 * transfer folder.
 */
export async function exportServerTranscript(input: {
  call: PluginRuntimeRpc
  sessionId: string
  launchDirectory?: string
  transferDirectory: string
  signal?: AbortSignal
}): Promise<
  | {
      ok: true
      path: string
      bytes: number
      sourceCwd: string
      sourceSessionId: string
      version: string | null
    }
  | { ok: false; reason: Unavailable }
> {
  const parts: Buffer[] = []
  let offset = 0
  let size: number | null = null
  let sourceSessionId = ''
  while (size === null || offset < size) {
    const answer = readAnswer.parse(
      await input.call(
        'handover.readTranscript',
        { sessionId: input.sessionId, offset, length: HANDOVER_TRANSCRIPT_CHUNK_BYTES },
        { timeoutMs: CHUNK_CALL_TIMEOUT_MS, ...(input.signal ? { signal: input.signal } : {}) }
      )
    )
    if (!answer.ok) {
      return answer
    }
    size ??= answer.size
    sourceSessionId = answer.providerSessionId
    const bytes = Buffer.from(answer.chunk, 'base64')
    // The file shrank under us (Claude rewrote it): what was read stands.
    if (bytes.length === 0) {
      break
    }
    parts.push(bytes.subarray(0, Math.max(0, size - offset)))
    offset += bytes.length
    if (offset > claudeHandoverRawReadLimit(PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES)) {
      return { ok: false, reason: 'too_large' }
    }
  }
  const exported = await finishClaudeHandoverExport(Buffer.concat(parts).toString('utf8'), {
    ...(input.launchDirectory ? { launchDirectory: input.launchDirectory } : {}),
    transferDirectory: input.transferDirectory,
    maxBytes: PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES
  })
  return exported.ok ? { ...exported, sourceSessionId } : exported
}

/**
 * Sends a rewritten transcript to a server in chunks; the server writes it under its own Claude
 * account home for the worktree it resolves `worktree` to. Any failure removes what arrived.
 */
export async function uploadServerTranscript(input: {
  call: PluginRuntimeRpc
  worktree: string
  providerSessionId: string
  text: string
  signal?: AbortSignal
}): Promise<void> {
  const bytes = Buffer.from(input.text, 'utf8')
  const options = {
    timeoutMs: CHUNK_CALL_TIMEOUT_MS,
    ...(input.signal ? { signal: input.signal } : {})
  }
  try {
    for (let offset = 0; offset === 0 || offset < bytes.length;) {
      const chunk = bytes.subarray(offset, offset + HANDOVER_TRANSCRIPT_CHUNK_BYTES)
      const end = offset + chunk.length
      await input.call(
        'handover.writeTranscript',
        {
          worktree: input.worktree,
          providerSessionId: input.providerSessionId,
          offset,
          chunk: chunk.toString('base64'),
          final: end >= bytes.length
        },
        options
      )
      offset = end
      if (chunk.length === 0) {
        break
      }
    }
  } catch (error) {
    await discardServerTranscript(input).catch(() => undefined)
    throw error
  }
}

export async function discardServerTranscript(input: {
  call: PluginRuntimeRpc
  worktree: string
  providerSessionId: string
}): Promise<void> {
  await input.call('handover.discardTranscript', {
    worktree: input.worktree,
    providerSessionId: input.providerSessionId
  })
}
