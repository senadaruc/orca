import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type {
  ClaudeRateLimitChoice,
  ClaudeRateLimitPrompt
} from '../../../../../shared/claude-rate-limit-prompt'
import { withTimeout } from '../../../../../shared/promise-timeout-fallback'
import {
  TerminalHandle,
  TerminalRespondToClaudeRateLimitPrompt
} from '../../../../../shared/rpc-contract/terminal-unary-params'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { writeFencedAgentKeys } from '../../../terminal-agent-fenced-keys'
import { defineMethod } from '../../core'

const PROMPT_TTL_MS = 45_000
const MAX_PROMPTS = 192
const SCREEN_READ_MS = 900
const FRAME_WAIT_MS = 1_400
const UP = '\x1b[A'
const DOWN = '\x1b[B'
const ENTER = '\r'

type Screen = NonNullable<ReturnType<OrcaRuntimeService['readCurrentClaudeRateLimitScreen']>>
type MenuScreen = Screen & { prompt: ClaudeRateLimitPrompt }
type Offer = {
  id: string
  screen: MenuScreen
  expires: number
  phase: 'offered' | 'navigating' | 'submitted'
}
type Result = 'applied' | 'changed' | 'unavailable' | 'unknown'

function sameBinding(a: Screen, b: Screen): boolean {
  return (
    a.binding.ptyId === b.binding.ptyId &&
    a.binding.processIncarnation === b.binding.processIncarnation &&
    a.binding.generation === b.binding.generation
  )
}

function sameMenu(a: MenuScreen, b: MenuScreen): boolean {
  return (
    sameBinding(a, b) &&
    a.prompt.body === b.prompt.body &&
    a.prompt.choices.every((choice, index) => choice.label === b.prompt.choices[index]?.label)
  )
}

function sameView(a: MenuScreen, b: MenuScreen): boolean {
  return sameMenu(a, b) && a.inputAt === b.inputAt && a.prompt.selected === b.prompt.selected
}

function hasMenu(screen: Screen | null): screen is MenuScreen {
  return screen?.prompt != null
}

async function readScreen(runtime: OrcaRuntimeService, terminal: string): Promise<Screen | null> {
  try {
    return await withTimeout(runtime.refreshClaudeRateLimitScreen(terminal), SCREEN_READ_MS, null)
  } catch {
    return null
  }
}

class ClaudeRateLimitOffers {
  private readonly offers = new Map<string, Offer>()

  async read(runtime: OrcaRuntimeService, terminal: string, expectedIncarnationId?: string) {
    const screen = await readScreen(runtime, terminal)
    if (
      !screen ||
      (expectedIncarnationId !== undefined &&
        screen.binding.processIncarnation !== expectedIncarnationId)
    ) {
      return null
    }
    const { ptyId } = screen.binding
    const previous = this.offers.get(ptyId)
    if (previous?.phase === 'navigating') {
      return null
    }
    if (!hasMenu(screen)) {
      this.offers.delete(ptyId)
      return null
    }
    if (previous?.phase === 'submitted' && sameMenu(previous.screen, screen)) {
      return null
    }
    const now = Date.now()
    const id =
      previous && previous.expires > now && sameView(previous.screen, screen)
        ? previous.id
        : randomBytes(16).toString('hex')
    this.offers.delete(ptyId)
    this.offers.set(ptyId, { id, screen, expires: now + PROMPT_TTL_MS, phase: 'offered' })
    if (this.offers.size > MAX_PROMPTS) {
      const oldest = this.offers.keys().next().value
      if (oldest !== undefined) {
        this.offers.delete(oldest)
      }
    }
    const { title, body, choices } = screen.prompt
    return { id, title, body, choices }
  }

  async answer(
    runtime: OrcaRuntimeService,
    terminal: string,
    promptId: string,
    choice: ClaudeRateLimitChoice,
    signal: AbortSignal,
    expectedIncarnationId?: string
  ): Promise<Result> {
    const initial = await readScreen(runtime, terminal)
    if (signal.aborted || !initial) {
      return 'unavailable'
    }
    const { ptyId } = initial.binding
    const offer = this.offers.get(ptyId)
    if (
      !offer ||
      offer.id !== promptId ||
      offer.phase !== 'offered' ||
      Date.now() >= offer.expires ||
      !hasMenu(initial) ||
      !sameView(offer.screen, initial) ||
      (expectedIncarnationId !== undefined &&
        initial.binding.processIncarnation !== expectedIncarnationId)
    ) {
      return 'changed'
    }
    const index = initial.prompt.choices.findIndex((option) => option.id === choice)
    if (index === -1) {
      return 'changed'
    }
    offer.phase = 'navigating'
    try {
      return await this.send(runtime, terminal, initial, offer, index, signal)
    } finally {
      if (offer.phase === 'navigating' && this.offers.get(ptyId) === offer) {
        this.offers.delete(ptyId)
      }
    }
  }

  private async send(
    runtime: OrcaRuntimeService,
    terminal: string,
    initial: MenuScreen,
    offer: Offer,
    index: number,
    signal: AbortSignal
  ): Promise<Result> {
    const { ptyId } = initial.binding
    let screen = initial
    for (let step = 0; step < 3; step++) {
      const frame = screen
      const delta = Math.sign(index - frame.prompt.selected)
      const keys = delta === 0 ? ENTER : delta < 0 ? UP : DOWN
      const receipt = await writeFencedAgentKeys(runtime, terminal, keys, {
        signal,
        beforeWrite: async () => {
          if (
            !(await withTimeout(
              runtime.canSendClaudeRateLimitKeys(terminal),
              SCREEN_READ_MS,
              false
            ))
          ) {
            throw new Error('claude_rate_limit_bindings_unavailable')
          }
          const fresh = await readScreen(runtime, terminal)
          if (!hasMenu(fresh) || !sameView(frame, fresh)) {
            throw new Error('claude_rate_limit_prompt_changed')
          }
        },
        fence: (writePtyId) => {
          const fresh = runtime.readCurrentClaudeRateLimitScreen(terminal)
          if (
            signal.aborted ||
            writePtyId !== ptyId ||
            this.offers.get(ptyId) !== offer ||
            !hasMenu(fresh) ||
            fresh.outputSequence !== frame.outputSequence ||
            !sameView(frame, fresh)
          ) {
            throw new Error('claude_rate_limit_prompt_changed')
          }
          if (delta === 0) {
            offer.phase = 'submitted'
          }
        }
      })
      if (receipt.outcome !== 'accepted') {
        return receipt.outcome === 'unknown' ? 'unknown' : 'changed'
      }
      if (delta === 0) {
        return 'applied'
      }
      const next = await waitForMove(runtime, terminal, frame, delta, signal)
      if (!next) {
        return 'changed'
      }
      screen = next
    }
    return 'changed'
  }
}

async function waitForMove(
  runtime: OrcaRuntimeService,
  terminal: string,
  frame: MenuScreen,
  delta: number,
  signal: AbortSignal
): Promise<MenuScreen | null> {
  const inputAt = runtime.terminalRunFacts.readLastDrivingInputAt(frame.binding.ptyId)
  const deadline = Date.now() + FRAME_WAIT_MS
  while (!signal.aborted && Date.now() < deadline) {
    const fresh = await readScreen(runtime, terminal)
    if (fresh) {
      if (!hasMenu(fresh) || !sameMenu(frame, fresh) || fresh.inputAt !== inputAt) {
        return null
      }
      if (
        fresh.outputSequence > frame.outputSequence &&
        fresh.prompt.selected !== frame.prompt.selected
      ) {
        return fresh.prompt.selected === frame.prompt.selected + delta ? fresh : null
      }
    }
    await delay(35)
  }
  return null
}

const offersByRuntime = new WeakMap<OrcaRuntimeService, ClaudeRateLimitOffers>()

function offers(runtime: OrcaRuntimeService): ClaudeRateLimitOffers {
  const existing = offersByRuntime.get(runtime)
  if (existing) {
    return existing
  }
  const created = new ClaudeRateLimitOffers()
  offersByRuntime.set(runtime, created)
  return created
}

export const TERMINAL_CLAUDE_RATE_LIMIT_METHODS = [
  defineMethod({
    name: 'terminal.claudeRateLimitPrompt',
    permission: 'workspace',
    params: TerminalHandle,
    handler: async ({ terminal, expectedIncarnationId }, { runtime }) => ({
      prompt: await offers(runtime).read(runtime, terminal, expectedIncarnationId)
    })
  }),
  defineMethod({
    name: 'terminal.respondToClaudeRateLimitPrompt',
    permission: 'workspace',
    params: TerminalRespondToClaudeRateLimitPrompt,
    handler: async (
      { terminal, promptId, choice, expectedIncarnationId },
      { runtime, signal }
    ) => ({
      result: await offers(runtime).answer(
        runtime,
        terminal,
        promptId,
        choice,
        signal ?? new AbortController().signal,
        expectedIncarnationId
      )
    })
  })
] as const
