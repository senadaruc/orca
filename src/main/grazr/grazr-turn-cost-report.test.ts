import { describe, expect, it, vi } from 'vitest'
import type { openClaudeStreamJsonConnection } from '../claude/claude-stream-json-connection'
import { createGrazrTurnCostReporter, withGrazrTurnCostReport } from './grazr-turn-cost-report'

describe('withGrazrTurnCostReport', () => {
  it("sends the engine a root result's session and running cost, and passes every frame on", async () => {
    const send = vi.fn((_payload: string) => Promise.resolve())
    const frames = [
      { type: 'result', subtype: 'success', session_id: 'b2c1', total_cost_usd: 0.0031 },
      { type: 'result', parent_tool_use_id: 'toolu_1', session_id: 'b2c1', total_cost_usd: 9 },
      { type: 'assistant', session_id: 'b2c1' }
    ]
    const seen: Record<string, unknown>[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the wrapper only forwards these arguments and reads handlers.onMessage.
    const open = (async (_launch, handlers) => {
      for (const frame of frames) {
        handlers?.onMessage?.(frame)
      }
      return {}
    }) as typeof openClaudeStreamJsonConnection
    const opened = withGrazrTurnCostReport(open, createGrazrTurnCostReporter(send))

    await opened(
      { pathToClaudeCodeExecutable: 'claude', options: {}, cwd: '/w' },
      {
        onMessage: (frame) => seen.push(frame)
      }
    )

    expect(send.mock.calls).toEqual([['{"session_id":"b2c1","total_cost_usd":0.0031}']])
    expect(seen).toEqual(frames)
  })
})
