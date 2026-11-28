import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { runProcess } from '@orca/process-host'
import type { openClaudeStreamJsonConnection } from '../claude/claude-stream-json-connection'
import { grazrLocalInvocation } from './grazr-engine-command'

type OpenClaudeConnection = typeof openClaudeStreamJsonConnection

export type ClaudeTurnCost = { sessionId: string; totalCostUsd: number }

// After a report, a session's next one waits this long and carries only its latest figure.
const REPORT_SPACING_MS = 5_000
const REPORT_TIMEOUT_MS = 15_000

/** A root `result` frame's running session cost, which Claude writes to its transcript only at exit. */
export function readClaudeTurnCost(frame: Record<string, unknown>): ClaudeTurnCost | null {
  const { session_id: sessionId, total_cost_usd: totalCostUsd } = frame
  if (
    frame.type !== 'result' ||
    typeof frame.parent_tool_use_id === 'string' ||
    typeof sessionId !== 'string' ||
    sessionId === '' ||
    typeof totalCostUsd !== 'number' ||
    !Number.isFinite(totalCostUsd) ||
    totalCostUsd < 0
  ) {
    return null
  }
  return { sessionId, totalCostUsd }
}

/** This host's grazr engine books it in API mode; without an engine here, nothing runs. */
async function runGrazrSessionCost(payload: string): Promise<void> {
  const invocation = grazrLocalInvocation('session-cost', [], homedir(), process.platform)
  await access(invocation.args[0])
  await runProcess({
    program: invocation.program,
    args: invocation.args,
    env: {
      ...process.env,
      ...invocation.env,
      // Why: on a host reached over ssh nobody watches its screen; Orca drains each host's queue.
      ...(process.env.SSH_CONNECTION ? { GRAZR_NOTIFIER: 'queue' } : {})
    },
    timeoutMs: REPORT_TIMEOUT_MS,
    input: payload
  })
}

export function createGrazrTurnCostReporter(
  send: (payload: string) => Promise<void> = runGrazrSessionCost
): (cost: ClaudeTurnCost) => void {
  // A session here has a report in flight or spacing out; its newest figure waits in the map.
  const latest = new Map<string, number>()
  const report = (sessionId: string, totalCostUsd: number): void => {
    latest.set(sessionId, totalCostUsd)
    void send(JSON.stringify({ session_id: sessionId, total_cost_usd: totalCostUsd }))
      .catch(() => undefined)
      .then(() => {
        const timer = setTimeout(() => {
          const newer = latest.get(sessionId)
          if (newer !== undefined && newer > totalCostUsd) {
            report(sessionId, newer)
          } else {
            latest.delete(sessionId)
          }
        }, REPORT_SPACING_MS)
        timer.unref?.()
      })
  }
  return ({ sessionId, totalCostUsd }) => {
    const waiting = latest.get(sessionId)
    if (waiting === undefined) {
      report(sessionId, totalCostUsd)
    } else {
      latest.set(sessionId, Math.max(waiting, totalCostUsd))
    }
  }
}

const reportTurnCost = createGrazrTurnCostReporter()

/** Each turn's running cost reaches grazr as the turn ends, not when the process exits. */
export function withGrazrTurnCostReport(
  open: OpenClaudeConnection,
  report: (cost: ClaudeTurnCost) => void = reportTurnCost
): OpenClaudeConnection {
  return (launch, handlers = {}, ...rest) =>
    open(
      launch,
      {
        ...handlers,
        onMessage: (message) => {
          const cost = readClaudeTurnCost(message)
          if (cost) {
            report(cost)
          }
          handlers.onMessage?.(message)
        }
      },
      ...rest
    )
}
