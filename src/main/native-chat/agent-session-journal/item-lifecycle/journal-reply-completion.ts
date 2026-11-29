import type { AgentJournalItemBody } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  withJournalReasoningLifecycle,
  type JournalReasoningLifecycle
} from './journal-reasoning-row'

/**
 * An assistant reply's final revision, stamped with the host time its provider ended it. It
 * gets no `state`, which marks reasoning rows only, so every renderer keeps drawing an ordinary
 * reply. Absent while the reply streams and when it ended incomplete: its turn's item says how
 * the turn ended.
 */
export function withJournalReplyCompletion(
  body: AgentJournalItemBody,
  completedAt: number
): AgentJournalItemBody {
  return body.kind === 'message' && body.role === 'assistant' ? { ...body, completedAt } : body
}

/** A row's reasoning lifecycle, and its reply completion when its provider ended it complete. */
export function withJournalMessageLifecycle(
  body: AgentJournalItemBody,
  reasoning: JournalReasoningLifecycle,
  replyCompletedAt?: number
): AgentJournalItemBody {
  const withReasoning = withJournalReasoningLifecycle(body, reasoning)
  return replyCompletedAt === undefined
    ? withReasoning
    : withJournalReplyCompletion(withReasoning, replyCompletedAt)
}
