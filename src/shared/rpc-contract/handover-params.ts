import { z } from 'zod'
import { WorktreeSelector } from './git-params'
import { AGENT_SESSION_ID_MAX_LENGTH } from '../agent-session/agent-session-wire'

/** Raw bytes per transcript chunk; base64 keeps a chunk under a paired server's request frame. */
export const HANDOVER_TRANSCRIPT_CHUNK_BYTES = 512 * 1024
const CHUNK_BASE64_MAX = Math.ceil(HANDOVER_TRANSCRIPT_CHUNK_BYTES / 3) * 4
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const sessionId = z.string().min(1).max(AGENT_SESSION_ID_MAX_LENGTH)
const offset = z.number().int().min(0)

/** `handover.sessions`: this host's chat records, or the one `sessionId` names. */
export const HandoverSessions = z.object({ sessionId: sessionId.optional() })

/** `handover.brief`: Orca's hand-off excerpt of one chat. */
export const HandoverBrief = z.object({ sessionId })

/** `handover.readTranscript`: raw bytes of a Claude chat's transcript on this host. */
export const HandoverReadTranscript = z.object({
  sessionId,
  offset,
  length: z.number().int().min(1).max(HANDOVER_TRANSCRIPT_CHUNK_BYTES)
})

/** `handover.writeTranscript`: one chunk of a received transcript for a worktree on this host. */
export const HandoverWriteTranscript = WorktreeSelector.extend({
  /** The new Claude session id; it names the file, so only a UUID. */
  providerSessionId: z.string().regex(UUID),
  offset,
  chunk: z.string().max(CHUNK_BASE64_MAX).regex(BASE64),
  final: z.boolean()
})

/** `handover.discardTranscript`: removes a received transcript a chat was not created from. */
export const HandoverDiscardTranscript = WorktreeSelector.extend({
  providerSessionId: z.string().regex(UUID)
})
