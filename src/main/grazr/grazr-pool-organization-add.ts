import { z } from 'zod'
import type { GrazrPoolAddRequest, GrazrPoolAddResult } from '../../shared/grazr-api-types'
import { GRAZR_POOL_STATES } from '../../shared/grazr-status-report'
import { translateMain } from '../i18n/main-i18n'
import { grazrOrgArgs } from './grazr-engine-command'
import { grazrJsonReply } from './grazr-engine-outcome'
import type { GrazrRunResult } from './grazr-engine-runner'
import {
  describeGrazrPoolError,
  grazrPoolFailure,
  grazrPoolReadiness,
  grazrPoolRefusalReason,
  grazrPoolRunFailure,
  grazrPoolStatusOf
} from './grazr-pool-failure'
import type { GrazrHostRun } from './grazr-pool-engine'
import type { GrazrService } from './grazr-service'

// `org add --stdin`: the key goes to the engine as bytes on its stdin and is zeroed after the run.
// Every string sent back is cleared of that key and of anything shaped like one.

export type GrazrPoolAddDeps = { grazr: Pick<GrazrService, 'status' | 'onHost'> }

// A keychain write can wait on a locked keychain's refusal.
const ADD_TIMEOUT_MS = 60_000
const REDACTED = '[redacted]'

const AddReplySchema = z.union([
  z.object({
    ok: z.literal(true),
    organization: z
      .object({
        label: z.string(),
        state: z.enum([...GRAZR_POOL_STATES, 'unknown']).catch('unknown'),
        auto_reload_attested_at: z.string().nullable().catch(null)
      })
      .nullable()
      .catch(null)
  }),
  z.object({ ok: z.literal(false), error: z.string().catch('') })
])

// An engine from before `org add --stdin` answers these flags with its usage, exit 2.
const isUsageReply = (result: GrazrRunResult): boolean =>
  result.code === 2 && /usage: grazr\.py org/.test(`${result.stderr}\n${result.stdout}`)

function replyOf(run: GrazrHostRun, result: GrazrRunResult, label: string): GrazrPoolAddResult {
  const reply = AddReplySchema.safeParse(grazrJsonReply(result.stdout))
  if (reply.success) {
    if (!reply.data.ok) {
      return grazrPoolFailure(grazrPoolRefusalReason(reply.data.error), reply.data.error)
    }
    const added = reply.data.organization
    return {
      ok: true,
      label: added?.label ?? label,
      state: added?.state ?? 'unknown',
      attested: (added?.auto_reload_attested_at ?? null) !== null
    }
  }
  if (isUsageReply(result)) {
    return grazrPoolFailure(
      'engine-too-old',
      translateMain(
        'grazr.main.poolAddEngineTooOld',
        'The engine on {{host}} cannot add an organization from Orca yet. Update it first.',
        { host: run.label }
      )
    )
  }
  return grazrPoolRunFailure(
    run,
    result,
    translateMain('grazr.main.noAddReply', 'The engine printed no reply to the new organization.')
  )
}

function withoutKey(result: GrazrPoolAddResult, key: string): GrazrPoolAddResult {
  const clean = (text: string): string => (key === '' ? text : text.split(key).join(REDACTED))
  return result.ok
    ? { ...result, label: clean(result.label) }
    : { ...result, message: clean(result.message) }
}

async function addOn(
  deps: GrazrPoolAddDeps,
  request: GrazrPoolAddRequest,
  input: Buffer
): Promise<GrazrPoolAddResult> {
  const unready = grazrPoolReadiness(await grazrPoolStatusOf(deps.grazr, request.host))
  if (unready !== null) {
    return unready
  }
  const args = grazrOrgArgs({
    op: 'add',
    label: request.label,
    account: request.account,
    grant: String(Math.round(request.grantUsd * 100) / 100),
    renewsDay: request.renewsDay,
    attested: request.attested
  })
  const outcome = await deps.grazr.onHost(request.host, async (run) =>
    replyOf(run, await run.withInput('org', args, input, ADD_TIMEOUT_MS), request.label)
  )
  return outcome.ran ? outcome.value : grazrPoolFailure(outcome.reason, outcome.message)
}

/** Never throws: a failure comes back typed, so no handler logs it or hands its text to a renderer. */
export async function addGrazrPoolOrganization(
  deps: GrazrPoolAddDeps,
  request: GrazrPoolAddRequest
): Promise<GrazrPoolAddResult> {
  const input = Buffer.from(request.key, 'utf8')
  try {
    return withoutKey(await addOn(deps, request, input), request.key)
  } catch (error) {
    return withoutKey(grazrPoolFailure('refused', describeGrazrPoolError(error)), request.key)
  } finally {
    input.fill(0)
  }
}
