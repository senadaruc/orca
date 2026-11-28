/**
 * Which lines of a Claude transcript travel to another person. An allowlist: a line kind Claude
 * adds later stays home until someone reads it and adds it here. Checked against Claude Code
 * 2.1.332 transcripts.
 */

// The conversation and its names. `summary` is the older compaction/title line.
const CONVERSATION_LINE_TYPES: ReadonlySet<string> = new Set([
  'user',
  'assistant',
  'system',
  'attachment',
  'summary',
  'ai-title',
  'custom-title',
  'agent-name'
])

// What the model saw and said. Left out: permission and plan/auto mode state, allowed tools,
// MCP, skill and tool listings, prompt and environment snapshots, scheduled tasks, remote
// session links and the organisation id, all of which are the sender's set-up, not the talk.
const CONVERSATION_ATTACHMENTS: ReadonlySet<string> = new Set([
  'file',
  'edited_text_file',
  'compact_file_reference',
  'plan_file_reference',
  'queued_command',
  'diagnostics',
  'date',
  'hook_success',
  'hook_additional_context',
  'hook_non_blocking_error',
  'task_status',
  'task_reminder',
  'goal_status',
  'thinking_drop',
  'total_tokens_reminder',
  'silent_turn_reminder',
  'batching_reminder_sent',
  'read_truncation_notice',
  'ultrathink_effort'
])

// `compact_boundary` is how a resume finds the history behind a compaction.
const CONVERSATION_SYSTEM_SUBTYPES: ReadonlySet<string> = new Set([
  'compact_boundary',
  'turn_duration',
  'stop_hook_summary',
  'away_summary',
  'informational',
  'local_command',
  'model_refusal_no_fallback'
])

// Account ids, and the sender's permission mode and how it decided a tool use, on kept lines.
const CONTROL_KEYS = [
  'accountUuid',
  'organizationUuid',
  'ownerAccountUuid',
  'ownerOrganizationUuid',
  'permissionMode',
  'permissionDecision'
] as const

// Links a dropped line may be the target of.
const LINK_KEYS = ['parentUuid', 'logicalParentUuid', 'leafUuid'] as const

export type ClaudeTranscriptEntry = Record<string, unknown>

function travels(entry: ClaudeTranscriptEntry): boolean {
  const type = typeof entry.type === 'string' ? entry.type : ''
  if (!CONVERSATION_LINE_TYPES.has(type)) {
    return false
  }
  if (type === 'attachment') {
    const attachment = entry.attachment
    const kind =
      typeof attachment === 'object' && attachment !== null && 'type' in attachment
        ? attachment.type
        : undefined
    return typeof kind === 'string' && CONVERSATION_ATTACHMENTS.has(kind)
  }
  if (type === 'system') {
    return typeof entry.subtype === 'string' && CONVERSATION_SYSTEM_SUBTYPES.has(entry.subtype)
  }
  return true
}

function uuidOf(entry: ClaudeTranscriptEntry, key: string): string | null {
  const value = entry[key]
  return typeof value === 'string' && value ? value : null
}

/** Each dropped line's nearest kept ancestor, resolved once per line (null at a chain's root). */
function keptAncestors(droppedParent: ReadonlyMap<string, string | null>) {
  const resolved = new Map<string, string | null>()
  return (uuid: string): string | null => {
    const path = new Set<string>()
    let current: string | null = uuid
    while (current !== null && droppedParent.has(current) && !resolved.has(current)) {
      // A cycle of dropped lines leads nowhere kept.
      if (path.has(current)) {
        current = null
        break
      }
      path.add(current)
      current = droppedParent.get(current) ?? null
    }
    const answer: string | null =
      current !== null && resolved.has(current) ? (resolved.get(current) ?? null) : current
    for (const step of path) {
      resolved.set(step, answer)
    }
    return answer
  }
}

/**
 * The entries that travel, without control keys; a link to a dropped line moves to its nearest
 * kept ancestor, so the chain stays whole.
 */
export function travellingClaudeTranscriptEntries(
  entries: readonly ClaudeTranscriptEntry[]
): ClaudeTranscriptEntry[] {
  const droppedParent = new Map<string, string | null>()
  for (const entry of entries) {
    const uuid = uuidOf(entry, 'uuid')
    if (uuid && !travels(entry)) {
      droppedParent.set(uuid, uuidOf(entry, 'parentUuid'))
    }
  }
  const keptAncestor = keptAncestors(droppedParent)
  return entries.flatMap((original) => {
    if (!travels(original)) {
      return []
    }
    const entry = { ...original }
    for (const key of CONTROL_KEYS) {
      delete entry[key]
    }
    for (const key of LINK_KEYS) {
      const target = uuidOf(original, key)
      if (target !== null && droppedParent.has(target)) {
        entry[key] = keptAncestor(target)
      }
    }
    return [entry]
  })
}
