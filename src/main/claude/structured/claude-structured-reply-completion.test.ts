import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { createClaudeJournalTranslator } from './journal/claude-structured-journal-translation'

function setup() {
  const rows = new Map<string, AgentJournalItemBody>()
  const translator = createClaudeJournalTranslator({
    sink: {
      appendItem: (identity, body) => {
        if (body.kind === 'message' && body.role === 'assistant') {
          rows.set(agentJournalItemKey(identity), body)
        }
      },
      appendTombstone: vi.fn(),
      publish: vi.fn()
    }
  })
  const frame = (message: Record<string, unknown>, observedAt: number, startsTurn = false) =>
    translator.handle({
      type: 'message',
      sessionId: 'orca-session',
      observedAt,
      ...(startsTurn ? { startsTurn: true as const } : {}),
      message: { session_id: 'session', parent_tool_use_id: null, ...message }
    })
  const stream = (uuid: string, event: Record<string, unknown>, observedAt: number) =>
    frame({ type: 'stream_event', uuid, event }, observedAt)
  // A recorded stream-json reply: the prompt, message_start, a text block streamed in deltas.
  const streamReply = () => {
    frame(
      {
        type: 'user',
        uuid: 'user-1',
        message: { role: 'user', content: [{ type: 'text', text: 'Say hello' }] }
      },
      1_000,
      true
    )
    stream('start', { type: 'message_start', message: { id: 'message-1' } }, 1_100)
    stream(
      'block',
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      1_200
    )
    stream(
      'delta-1',
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello ' } },
      1_300
    )
    stream(
      'delta-2',
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'there' } },
      1_400
    )
    translator.flush()
  }
  return { rows, translator, frame, streamReply }
}

afterEach(() => vi.useRealTimers())

describe('structured Claude reply completion', () => {
  it('leaves a streaming reply open and marks its final revision complete at message end', () => {
    vi.useFakeTimers()
    const { rows, translator, frame, streamReply } = setup()
    streamReply()
    expect([...rows.values()]).toEqual([
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Hello there' }] }
    ])
    frame(
      {
        type: 'assistant',
        uuid: 'assistant-1',
        message: {
          id: 'message-1',
          role: 'assistant',
          content: [{ type: 'text', text: 'Hello there' }]
        }
      },
      2_000
    )
    frame({ type: 'result', subtype: 'success', uuid: 'result-1', result: 'Hello there' }, 2_500)
    expect([...rows.values()]).toEqual([
      {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'Hello there' }],
        completedAt: 2_000
      }
    ])
    translator.dispose()
  })

  it('completes a reply whose final frame never came when its turn succeeds', () => {
    vi.useFakeTimers()
    const { rows, translator, frame, streamReply } = setup()
    streamReply()
    frame({ type: 'result', subtype: 'success', uuid: 'result-1', result: 'Hello there' }, 3_000)
    expect([...rows.values()]).toEqual([
      {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'Hello there' }],
        completedAt: 3_000
      }
    ])
    translator.dispose()
  })

  it('never marks a reply complete when its turn was interrupted', () => {
    vi.useFakeTimers()
    const { rows, translator, frame, streamReply } = setup()
    streamReply()
    frame(
      {
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        terminal_reason: 'aborted_streaming',
        uuid: 'result-1'
      },
      3_000
    )
    expect([...rows.values()].every((body) => !('completedAt' in body))).toBe(true)
    translator.dispose()
  })
})
