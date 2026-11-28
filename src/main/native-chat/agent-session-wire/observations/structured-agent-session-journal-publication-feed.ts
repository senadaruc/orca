import type { AgentJournalCursor } from '../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentSessionJournal } from '../../agent-session-journal/journal-store'

type JournalPublicationListener = (sessionId: string, cursor: AgentJournalCursor) => void

const listeners = new Set<JournalPublicationListener>()

/** Every session's journal publications, for observers outside the chat host (plugins). */
export function onStructuredAgentSessionJournalPublished(
  listener: JournalPublicationListener
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** A listener's failure must never fail the publication that woke it. */
export function publishStructuredAgentSessionJournal(
  sessionId: string,
  journal: Pick<AgentSessionJournal, 'cursor'>
): void {
  if (listeners.size === 0) {
    return
  }
  const cursor = journal.cursor()
  for (const listener of listeners) {
    try {
      listener(sessionId, cursor)
    } catch (error) {
      console.warn('[structured-agent-session] a journal publication listener threw', error)
    }
  }
}
