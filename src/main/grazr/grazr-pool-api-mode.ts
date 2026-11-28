import { z } from 'zod'
import type { GrazrApiModeRequest, GrazrApiModeResult } from '../../shared/grazr-api-types'
import { translateMain } from '../i18n/main-i18n'
import { grazrApiModeArgs, grazrOrgArgs, type GrazrVerb } from './grazr-engine-command'
import { grazrJsonReply } from './grazr-engine-outcome'
import type { GrazrRunResult } from './grazr-engine-runner'
import { supportsApiMode } from './grazr-engine-version'
import {
  describeGrazrPoolError,
  grazrPoolFailure,
  grazrPoolReadiness,
  grazrPoolRunFailure,
  grazrPoolStatusOf
} from './grazr-pool-failure'
import { redactGrazrKeys } from './grazr-pool-key-document'
import type { GrazrHostRun } from './grazr-pool-engine'
import type { GrazrService } from './grazr-service'

// API mode on one host. No key passes through here: that host's key helper reads it when Claude Code asks.

export type GrazrApiModeDeps = { grazr: Pick<GrazrService, 'status' | 'onHost'> }

const API_MODE_TIMEOUT_MS = 20_000

const ApiModeReplySchema = z.union([
  z.object({
    ok: z.literal(true),
    lines: z.array(z.string()).catch([]),
    warnings: z.array(z.string()).catch([])
  }),
  z.object({ ok: z.literal(false), error: z.string().catch('') })
])

function invocationOf(request: GrazrApiModeRequest): { verb: GrazrVerb; args: string[] } {
  switch (request.op) {
    case 'on':
      return {
        verb: 'api-mode',
        args: grazrApiModeArgs({
          op: 'on',
          onExhausted: request.onExhausted,
          allowUnattested: request.allowUnattested
        })
      }
    case 'off':
      return { verb: 'api-mode', args: grazrApiModeArgs({ op: 'off' }) }
    case 'use':
      return { verb: 'org', args: grazrOrgArgs({ op: 'use', label: request.label }) }
    case 'next':
      return { verb: 'org', args: grazrOrgArgs({ op: 'next' }) }
    case 'attest':
      return {
        verb: 'org',
        args: grazrOrgArgs({ op: 'attest', label: request.label, attested: request.attested })
      }
  }
}

// An engine without the verb answers with its usage on stderr, exit 2.
const isUsageReply = (result: GrazrRunResult): boolean =>
  result.code === 2 && /usage: grazr\.py/.test(`${result.stderr}\n${result.stdout}`)

const textLines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

function engineTooOld(host: string): GrazrApiModeResult {
  return grazrPoolFailure(
    'engine-too-old',
    translateMain(
      'grazr.main.apiModeEngineTooOld',
      'The engine on {{host}} has no API mode yet. Update it first.',
      { host }
    )
  )
}

function replyOf(run: GrazrHostRun, verb: GrazrVerb, result: GrazrRunResult): GrazrApiModeResult {
  if (verb === 'api-mode') {
    const reply = ApiModeReplySchema.safeParse(grazrJsonReply(result.stdout))
    if (reply.success) {
      return reply.data.ok
        ? {
            ok: true,
            lines: reply.data.lines.map(redactGrazrKeys),
            warnings: reply.data.warnings.map(redactGrazrKeys)
          }
        : grazrPoolFailure('refused', reply.data.error)
    }
  }
  if (isUsageReply(result)) {
    return engineTooOld(run.label)
  }
  const noReply = translateMain(
    'grazr.main.noApiModeReply',
    'The engine printed no API mode reply.'
  )
  if (verb === 'api-mode' || run.failureOf(result) !== null) {
    return grazrPoolRunFailure(run, result, noReply)
  }
  return { ok: true, lines: textLines(redactGrazrKeys(result.stdout)), warnings: [] }
}

async function changeOn(
  deps: GrazrApiModeDeps,
  request: GrazrApiModeRequest
): Promise<GrazrApiModeResult> {
  const status = await grazrPoolStatusOf(deps.grazr, request.host)
  const unready = grazrPoolReadiness(status)
  if (unready !== null) {
    return unready
  }
  if (status?.outcome.kind === 'ok' && !supportsApiMode(status.outcome.report.version)) {
    return engineTooOld(status.label)
  }
  const { verb, args } = invocationOf(request)
  const outcome = await deps.grazr.onHost(request.host, async (run) =>
    replyOf(run, verb, await run.run(verb, args, API_MODE_TIMEOUT_MS))
  )
  return outcome.ran ? outcome.value : grazrPoolFailure(outcome.reason, outcome.message)
}

/** Never throws: a failure comes back typed, so no handler logs it or hands its text to a renderer. */
export async function changeGrazrApiMode(
  deps: GrazrApiModeDeps,
  request: GrazrApiModeRequest
): Promise<GrazrApiModeResult> {
  try {
    return await changeOn(deps, request)
  } catch (error) {
    return grazrPoolFailure('refused', describeGrazrPoolError(error))
  }
}
