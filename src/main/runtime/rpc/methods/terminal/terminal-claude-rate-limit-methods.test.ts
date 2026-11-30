import { expect, it, vi } from 'vitest'
import { readClaudeRateLimitPrompt } from '../../../../../shared/claude-rate-limit-prompt'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import type { RuntimeTerminalWriteOptions } from '../../../terminal/input/runtime-terminal-writer'
import { TERMINAL_CLAUDE_RATE_LIMIT_METHODS } from './terminal-claude-rate-limit-methods'

const rows = [
  "\u23bf\u00a0You've hit your 5-hour limit\u00a0·\u00a0resets 9pm (UTC)",
  'Automatic continue stopped after repeated usage limit hits',
  '▔'.repeat(119),
  'What do you want to do?',
  '1. Stop and wait for limit to reset',
  '2. Wait here, then continue automatically at 9pm',
  '3. Switch to usage credits',
  'Enter to confirm · Esc to cancel'
]
const [read, respond] = TERMINAL_CLAUDE_RATE_LIMIT_METHODS

function setup() {
  let selected = 0
  let outputSequence = 12
  let inputAt = 1000
  let processIncarnation = 'original'
  const seen: string[] = []
  const view = () => ({
    binding: { ptyId: 'p', generation: 2, processIncarnation },
    outputSequence,
    inputAt,
    prompt: readClaudeRateLimitPrompt(
      rows.map((row, index) => (index === selected + 4 ? `❯ ${row}` : row))
    )
  })
  const runtime = {
    readCurrentClaudeRateLimitScreen: view,
    refreshClaudeRateLimitScreen: async () => view(),
    canSendClaudeRateLimitKeys: vi.fn(async () => true),
    terminalRunFacts: { readLastDrivingInputAt: () => inputAt },
    sendTerminal: async (
      _: string,
      action: { text: string },
      options: RuntimeTerminalWriteOptions
    ) => {
      await options.beforeWrite?.('p')
      options.reserveWrite?.('p')
      seen.push(action.text)
      if (action.text === '\x1b[B') {
        selected++
      }
      if (action.text === '\x1b[A') {
        selected--
      }
      outputSequence++
      inputAt++
      return { accepted: true, writeSettlement: { outcome: 'accepted' } }
    }
  }
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub implements only the runtime methods these handlers call
    context: { runtime: runtime as unknown as OrcaRuntimeService },
    runtime,
    seen,
    replacePty: () => (processIncarnation = 'replacement')
  }
}

it('navigates to a confirmed choice and rejects a duplicated response', async () => {
  const { context, seen } = setup()
  const { prompt } = await read.handler({ terminal: 'handle' }, context)
  expect(prompt?.choices.map(({ label }) => label)).toEqual([
    'Stop and wait for limit to reset',
    'Wait here, then continue automatically at 9pm',
    'Switch to usage credits'
  ])
  const params = { terminal: 'handle', promptId: prompt!.id, choice: 'credits' as const }
  expect(await respond.handler(params, context)).toEqual({ result: 'applied' })
  expect(await respond.handler(params, context)).toEqual({ result: 'changed' })
  expect(seen).toEqual(['\x1b[B', '\x1b[B', '\r'])
})

it('does not send to a replaced process or through unknown menu bindings', async () => {
  const first = setup()
  const { prompt } = await read.handler({ terminal: 'handle' }, first.context)
  const params = { terminal: 'handle', promptId: prompt!.id, choice: 'stop' as const }
  first.replacePty()
  expect(await respond.handler(params, first.context)).toEqual({ result: 'changed' })
  expect(first.seen).toEqual([])

  const second = setup()
  const current = await read.handler({ terminal: 'handle' }, second.context)
  second.runtime.canSendClaudeRateLimitKeys.mockResolvedValue(false)
  expect(
    await respond.handler({ ...params, promptId: current.prompt!.id }, second.context)
  ).toEqual({
    result: 'changed'
  })
  expect(second.seen).toEqual([])
})
