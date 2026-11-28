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

// Account ids, and the sender's permission mode, wherever a kept line carries them.
const CONTROL_KEYS = [
  'accountUuid',
  'organizationUuid',
  'ownerAccountUuid',
  'ownerOrganizationUuid',
  'permissionMode'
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

/**
 * The lines that travel, each as written unless it lost a control key or a link to a dropped
 * line; a link to a dropped line moves to that line's own parent, so the chain stays whole.
 */
export function travellingClaudeTranscriptLines(
  lines: readonly { text: string; entry: ClaudeTranscriptEntry }[]
): { text: string; entry: ClaudeTranscriptEntry }[] {
  const droppedParent = new Map<string, string | null>()
  for (const { entry } of lines) {
    const uuid = uuidOf(entry, 'uuid')
    if (uuid && !travels(entry)) {
      droppedParent.set(uuid, uuidOf(entry, 'parentUuid'))
    }
  }
  const keptAncestor = (uuid: string): string | null => {
    let current: string | null = uuid
    const seen = new Set<string>()
    while (current !== null && droppedParent.has(current) && !seen.has(current)) {
      seen.add(current)
      current = droppedParent.get(current) ?? null
    }
    return current !== null && droppedParent.has(current) ? null : current
  }
  return lines.flatMap((line) => {
    if (!travels(line.entry)) {
      return []
    }
    const relinked = LINK_KEYS.filter((key) => {
      const target = uuidOf(line.entry, key)
      return target !== null && droppedParent.has(target)
    })
    const stripped = CONTROL_KEYS.filter((key) => key in line.entry)
    if (relinked.length === 0 && stripped.length === 0) {
      return [line]
    }
    const entry = { ...line.entry }
    for (const key of stripped) {
      delete entry[key]
    }
    for (const key of relinked) {
      entry[key] = keptAncestor(uuidOf(line.entry, key) ?? '')
    }
    return [{ text: JSON.stringify(entry), entry }]
  })
}
