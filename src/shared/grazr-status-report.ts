import { z } from 'zod'

// The engine's `status --json`. Parsed leniently: an unknown field is ignored and a missing or
// malformed one takes its empty value, so an older or broken engine still renders.

// Parses each list item on its own and drops the ones that do not fit, rather than failing the list.
function listOf<Output>(item: z.ZodType<Output>) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((values) =>
      values.flatMap((value) => {
        const parsed = item.safeParse(value)
        return parsed.success ? [parsed.data] : []
      })
    )
}

const SnapshotEntrySchema = z.object({
  kind: z.string().catch(''),
  scope: z.string().nullable().catch(null),
  group: z.string().catch(''),
  remaining: z.number().nullable().catch(null),
  resets_at: z.string().nullable().catch(null)
})

// The subscription, from the account's OAuth profile: organizationType, organizationRateLimitTier, userRateLimitTier.
const PlanSchema = z.object({
  type: z.string(),
  tier: z.string().nullable().catch(null),
  seat_tier: z.string().nullable().catch(null)
})

const AccountSchema = z.object({
  id: z.string(),
  name: z.string().catch(''),
  email: z.string().nullable().catch(null),
  organization: z.string().nullable().catch(null),
  plan: PlanSchema.nullable().catch(null),
  // When the engine last wrote this account's reading, in epoch seconds.
  updated: z.number().nullable().catch(null),
  parked: z.boolean().catch(false),
  in_order: z.boolean().catch(false),
  first_reading_due: z.boolean().catch(false),
  blocked: z.string().nullable().catch(null),
  // Claude Code's own note of an unused limit reset; null when it made none, or the note has lapsed.
  unused_reset: z.object({ holds: z.boolean() }).nullable().catch(null),
  snapshot: z
    .unknown()
    .optional()
    .transform((value) => (Array.isArray(value) ? listOf(SnapshotEntrySchema).parse(value) : null))
})

export const GRAZR_POOL_STATES = [
  'ready',
  'low',
  'empty',
  'overdrawn',
  'no_key',
  'disabled'
] as const
// 'unknown' is a state a newer engine names that this one does not know.
export type GrazrPoolState = (typeof GRAZR_POOL_STATES)[number] | 'unknown'

const usd = z.number().finite().catch(0)
const time = z.string().nullable().catch(null)
const perHost = z.record(z.string(), z.number().finite()).catch({})

const PoolOrganizationSchema = z.object({
  id: z.string(),
  label: z.string(),
  organization_id: z.string().nullable().catch(null),
  // The key's fingerprint from the index, also when the key is on another host.
  fingerprint: z.string().nullable().catch(null),
  account_id: z.string().nullable().catch(null),
  account_name: z.string().nullable().catch(null),
  grant_usd: usd,
  reserve_usd: usd,
  renews_day: z.number().int().nullable().catch(null),
  // ISO dates (UTC days).
  cycle_start: time,
  renews_at: time,
  spent_usd: usd,
  spent_by_host: perHost,
  unknown_runs: z.number().int().catch(0),
  unknown_runs_by_host: perHost,
  remaining_usd: usd,
  state: z.enum([...GRAZR_POOL_STATES, 'unknown']).catch('unknown'),
  empty_until: time,
  empty_reason: z.string().nullable().catch(null),
  key: z
    .object({
      present: z.boolean().catch(false),
      store: z.string().nullable().catch(null),
      fingerprint: z.string().nullable().catch(null),
      stored_at: time
    })
    .catch({ present: false, store: null, fingerprint: null, stored_at: null }),
  last_run_at: time,
  reconciled_at: time,
  updated_at: time,
  settings_updated_at: time,
  auto_reload_attested_at: time,
  // The organization API mode has interactive sessions on; false on an engine from before API mode.
  active: z.boolean().catch(false),
  // Opaque here: main checks it strictly before any of it reaches another host.
  merge: z.record(z.string(), z.unknown()).nullable().catch(null)
})

const PoolOrganizationNameSchema = z.object({ id: z.string(), label: z.string() })

// API mode: interactive sessions on the pool's keys. Each host has its own.
const ApiModeSchema = z.object({
  enabled: z.boolean().catch(false),
  since: time,
  active: PoolOrganizationNameSchema.nullable().catch(null),
  next: PoolOrganizationNameSchema.nullable().catch(null),
  on_exhausted: z.enum(['subscription', 'stop']).catch('subscription'),
  entered_by: z.enum(['user', 'auto']).nullable().catch(null),
  allow_unattested: z.boolean().catch(false),
  skipped_unattested: listOf(PoolOrganizationNameSchema),
  helper_installed: z.boolean().catch(false),
  paused_subscription_rotation: z.boolean().catch(false)
})

// Null when the engine has no organization, and on an engine from before the pool.
const PoolSchema = z.object({
  host_id: z.string().nullable().catch(null),
  cli_installed: z.boolean().catch(false),
  total_grant_usd: usd,
  total_remaining_usd: usd,
  usable_here_usd: usd,
  organizations: listOf(PoolOrganizationSchema),
  // Null on an engine from before API mode (0.4.7+fork.23).
  api_mode: ApiModeSchema.nullable().catch(null)
})

const ReportSchema = z.object({
  version: z.string().nullable().catch(null),
  // Null when the engine does not say; the chip reads that as connected, as the engine always did.
  installed: z.boolean().nullable().catch(null),
  // The engine reports the managed config path, or null; a path or true both mean a managed profile.
  managed_profile: z
    .union([z.string(), z.boolean(), z.null()])
    .transform((value) => value === true || (typeof value === 'string' && value.length > 0))
    .catch(false),
  connection: z
    .object({
      statusline: z.string().nullable().catch(null),
      failure_hook: z.string().nullable().catch(null),
      foreign: z
        .object({ statusline: z.string().nullable().catch(null) })
        .nullable()
        .catch(null)
    })
    .catch({ statusline: null, failure_hook: null, foreign: null }),
  active: z
    .object({ id: z.string(), name: z.string().catch('') })
    .nullable()
    .catch(null),
  accounts: listOf(AccountSchema),
  order: listOf(z.string()),
  // When this host's rotation last changed (epoch seconds): the newer of a config write and the last swap.
  changed_at: z.number().nullable().catch(null),
  settings: z
    .object({
      enabled: z.boolean().catch(false),
      model_limits: z.boolean().catch(false),
      thresholds: z
        .object({ session: z.number().catch(0), weekly: z.number().catch(0) })
        .catch({ session: 0, weekly: 0 })
    })
    .catch({ enabled: false, model_limits: false, thresholds: { session: 0, weekly: 0 } }),
  pool: PoolSchema.nullable().catch(null)
})

export type GrazrStatusReport = z.infer<typeof ReportSchema>
export type GrazrPool = z.infer<typeof PoolSchema>
export type GrazrPoolOrganization = z.infer<typeof PoolOrganizationSchema>
export type GrazrApiMode = z.infer<typeof ApiModeSchema>
export type GrazrApiModeOnExhausted = GrazrApiMode['on_exhausted']
export type GrazrStatusAccount = z.infer<typeof AccountSchema>
export type GrazrSnapshotEntry = z.infer<typeof SnapshotEntrySchema>
export type GrazrPlan = z.infer<typeof PlanSchema>

const PLAN_NAMES: Record<string, string> = {
  claude_pro: 'Pro',
  claude_max: 'Max',
  claude_team: 'Team',
  claude_enterprise: 'Enterprise'
}

// "5x" from "default_claude_max_5x".
function multiplierOf(tier: string | null): string | null {
  const last = tier?.split('_').at(-1)
  return last !== undefined && /^\d+x$/.test(last) ? last : null
}

// Mirrors is_ultra in the engine: Max 20x was renamed Ultra, and its plan type may itself say ultra.
export function isGrazrUltraPlan(plan: GrazrPlan): boolean {
  const lower = (value: string | null): string => value?.toLowerCase() ?? ''
  const { type, tier, seat_tier: seatTier } = plan
  return (
    lower(tier).endsWith('max_20x') ||
    lower(seatTier).endsWith('max_20x') ||
    [type, tier, seatTier].some((value) => lower(value).includes('ultra'))
  )
}

/** "Pro", "Ultra" (formerly Max 20x), "Team 5x": the plan with its usage multiplier, the seat's own before the organization's. */
export function grazrPlanLabel(plan: GrazrPlan): string {
  if (isGrazrUltraPlan(plan)) {
    return 'Ultra'
  }
  const name =
    PLAN_NAMES[plan.type] ??
    plan.type
      .replace(/^claude_/, '')
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  const multiplier = multiplierOf(plan.seat_tier) ?? multiplierOf(plan.tier)
  return multiplier === null ? name : `${name} ${multiplier}`
}

/** Null when the text is not a JSON object; a JSON object that lacks fields still parses. */
export function parseGrazrStatusReport(text: string): GrazrStatusReport | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = ReportSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
