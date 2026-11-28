import type { AgentJournalCursor } from '../../shared/agent-session/journal/agent-session-journal-identity'
import type { PluginEventName } from '../../shared/plugins/manifest/plugin-manifest'

type PluginEvents = {
  emitEvent(event: PluginEventName, payload: unknown): void
  wantsEvent(event: PluginEventName): boolean
}

const EVENT = 'agent.session.changed'
/** At most ten pokes a second per chat; a streaming reply publishes far more often. */
export const PLUGIN_AGENT_SESSION_CHANGE_INTERVAL_MS = 100

type ChangeWindow = { timer: ReturnType<typeof setTimeout>; cursor: AgentJournalCursor | null }

/**
 * `agent.session.changed` per journal publication: the first in a window goes out at once, later
 * ones fold into one at the window's end carrying the newest cursor.
 */
export function createPluginAgentSessionChangeForwarder(
  events: PluginEvents,
  intervalMs = PLUGIN_AGENT_SESSION_CHANGE_INTERVAL_MS
): { publish(sessionId: string, cursor: AgentJournalCursor): void; dispose(): void } {
  const windows = new Map<string, ChangeWindow>()
  const emit = (sessionId: string, cursor: AgentJournalCursor): void =>
    events.emitEvent(EVENT, {
      sessionId,
      cursor: { epoch: cursor.epoch, sequence: cursor.sequence }
    })
  const open = (sessionId: string): ReturnType<typeof setTimeout> => {
    const timer = setTimeout(() => {
      const pending = windows.get(sessionId)
      if (!pending?.cursor) {
        windows.delete(sessionId)
        return
      }
      const { cursor } = pending
      pending.cursor = null
      pending.timer = open(sessionId)
      emit(sessionId, cursor)
    }, intervalMs)
    timer.unref?.()
    return timer
  }
  return {
    publish(sessionId, cursor) {
      const pending = windows.get(sessionId)
      if (pending) {
        pending.cursor = cursor
        return
      }
      if (!events.wantsEvent(EVENT)) {
        return
      }
      windows.set(sessionId, { timer: open(sessionId), cursor: null })
      emit(sessionId, cursor)
    },
    dispose() {
      for (const pending of windows.values()) {
        clearTimeout(pending.timer)
      }
      windows.clear()
    }
  }
}
