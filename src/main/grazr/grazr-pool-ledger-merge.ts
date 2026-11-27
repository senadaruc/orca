import { z } from 'zod'
import { GrazrPoolLabelSchema } from '../../shared/grazr-pool-fields'
import {
  sameGrazrPoolOrganization,
  type GrazrPoolOrganizationIdentity
} from '../../shared/grazr-pool-view'
import type { GrazrPoolOrganization } from '../../shared/grazr-status-report'

// The `org merge --stdin` documents, one per host. A host is trusted with nothing but its own
// counts: from each host only the counters under its own host id go on (the engine takes the
// larger of every foreign id's, so a host could otherwise raise another's), only this computer's
// shared settings go on, and an empty mark only from a host that holds the key. Every entry is
// checked strictly first; one that fails is dropped and named as that host's problem.

// orgs.new_id: secrets.token_hex(8).
const HOST_ID = /^[0-9a-f]{16}$/
const MAX_USD = 1_000_000
const MAX_RUNS = 1_000_000
const MAX_CYCLES = 12
const MAX_HOSTS_PER_CYCLE = 64
// orgsync refuses a whole document holding this, so one free-text field could stop every host.
const KEY_SHAPE = 'sk-ant-'
// orgs.iso's form: whole seconds, or milli- or microseconds, with an offset.
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(?:\d{3}|\d{6}))?(?:Z|[+-]\d{2}:\d{2})$/

const Time = z
  .string()
  .regex(TIME)
  .pipe(z.iso.datetime({ offset: true }))
const Usd = z.number().min(0).max(MAX_USD)
const Runs = z.number().int().min(0).max(MAX_RUNS)

function counters<Value extends z.ZodType<number>>(value: Value) {
  return z
    .record(z.iso.date(), z.record(z.string().regex(HOST_ID), value))
    .refine(
      (cycles) =>
        Object.keys(cycles).length <= MAX_CYCLES &&
        Object.values(cycles).every((hosts) => Object.keys(hosts).length <= MAX_HOSTS_PER_CYCLE)
    )
}

// orgs.projection, every field; a field it does not write is not forwarded.
const MergeEntrySchema = z.object({
  organization_id: z
    .string()
    .regex(/^[A-Za-z0-9_.:-]{1,128}$/)
    .nullable(),
  fingerprint: z
    .string()
    .regex(/^[0-9a-f]{8}$/)
    .nullable(),
  spent: counters(Usd),
  unknown_runs_by_host: counters(Runs),
  adjust_usd: z.number().min(-MAX_USD).max(MAX_USD),
  reconciled_at: Time.nullable(),
  empty_until: Time.nullable(),
  empty_reason: z
    .string()
    .max(200)
    .refine((reason) => !reason.includes(KEY_SHAPE))
    .nullable(),
  grant_usd: Usd,
  renews_day: z.number().int().min(1).max(31),
  settings_updated_at: Time.nullable()
})

type CheckedEntry = z.infer<typeof MergeEntrySchema>
type Counters = CheckedEntry['spent']

/** What reaches a host. Absent fields are no opinion to orgs.fold: no settings_updated_at leaves
 *  the grant and renewal day, no reconciled_at the correction, no empty_until the empty mark. */
export type GrazrPoolMergeEntry = Pick<
  CheckedEntry,
  'organization_id' | 'fingerprint' | 'spent' | 'unknown_runs_by_host'
> &
  Partial<
    Pick<
      CheckedEntry,
      | 'adjust_usd'
      | 'reconciled_at'
      | 'grant_usd'
      | 'renews_day'
      | 'settings_updated_at'
      | 'empty_until'
      | 'empty_reason'
    >
  >

export type GrazrPoolMergeDocument = {
  grazr_org_merge: 1
  organizations: GrazrPoolMergeEntry[]
}

export type GrazrPoolMergeSource = {
  hostKey: string
  hostLabel: string
  /** This computer: the only host whose shared settings are forwarded. */
  local: boolean
  /** The host's `pool.host_id`, the one id its own counters are under. */
  hostId: string | null
  organizations: readonly (Pick<
    GrazrPoolOrganization,
    'label' | 'organization_id' | 'fingerprint' | 'merge'
  > & { key: Pick<GrazrPoolOrganization['key'], 'present'> })[]
}

/** malformed: labels of entries dropped (a label not in the engine's form is left out).
 *  no-host-id: the host names no id, so none of its counts can be told as its own.
 *  shared-host-id: other hosts name the same id, as a copied state folder would. */
export type GrazrPoolMergeProblem =
  | { kind: 'malformed'; labels: string[] }
  | { kind: 'no-host-id' }
  | { kind: 'shared-host-id'; withHosts: string[] }

export type GrazrPoolMergePlan = {
  /** By host key; a host with nothing to take has none. */
  documents: Map<string, GrazrPoolMergeDocument>
  problems: Map<string, GrazrPoolMergeProblem[]>
}

type Sanitized = { hostKey: string; entries: GrazrPoolMergeEntry[] }

function ownCounters(cycles: Counters, hostId: string | null): Counters {
  if (hostId === null) {
    return {}
  }
  const own: Counters = {}
  for (const [cycle, hosts] of Object.entries(cycles)) {
    const value = hosts[hostId]
    if (value !== undefined) {
      own[cycle] = { [hostId]: value }
    }
  }
  return own
}

// Null when the host may not count under its own id this round, with why.
function ownHostIds(
  sources: readonly GrazrPoolMergeSource[],
  addProblem: (hostKey: string, problem: GrazrPoolMergeProblem) => void
): Map<string, string | null> {
  const owners = new Map<string, GrazrPoolMergeSource[]>()
  for (const source of sources) {
    if (source.hostId !== null && HOST_ID.test(source.hostId)) {
      owners.set(source.hostId, [...(owners.get(source.hostId) ?? []), source])
    }
  }
  const own = new Map<string, string | null>()
  for (const source of sources) {
    const sharing = source.hostId === null ? undefined : owners.get(source.hostId)
    if (sharing === undefined) {
      own.set(source.hostKey, null)
      if (source.organizations.length > 0) {
        addProblem(source.hostKey, { kind: 'no-host-id' })
      }
    } else if (sharing.length === 1 || source.local) {
      own.set(source.hostKey, source.hostId)
    } else {
      own.set(source.hostKey, null)
      addProblem(source.hostKey, {
        kind: 'shared-host-id',
        withHosts: sharing.filter((other) => other !== source).map((other) => other.hostLabel)
      })
    }
  }
  return own
}

function sanitize(
  source: GrazrPoolMergeSource,
  hostId: string | null
): { entries: GrazrPoolMergeEntry[]; dropped: string[] } {
  const entries: GrazrPoolMergeEntry[] = []
  const dropped: string[] = []
  for (const organization of source.organizations) {
    if (
      organization.merge === null ||
      (organization.organization_id === null && organization.fingerprint === null)
    ) {
      continue
    }
    const parsed = MergeEntrySchema.safeParse(organization.merge)
    if (!parsed.success || !sameGrazrPoolOrganization(parsed.data, organization)) {
      dropped.push(organization.label)
      continue
    }
    const checked = parsed.data
    const entry: GrazrPoolMergeEntry = {
      organization_id: checked.organization_id,
      fingerprint: checked.fingerprint,
      spent: ownCounters(checked.spent, hostId),
      unknown_runs_by_host: ownCounters(checked.unknown_runs_by_host, hostId)
    }
    if (source.local) {
      entry.grant_usd = checked.grant_usd
      entry.renews_day = checked.renews_day
      entry.settings_updated_at = checked.settings_updated_at
      entry.adjust_usd = checked.adjust_usd
      entry.reconciled_at = checked.reconciled_at
    }
    // The engine bounds a mark by the next renewal, and a mark only keeps a host from spending.
    if (organization.key.present && checked.empty_until !== null) {
      entry.empty_until = checked.empty_until
      entry.empty_reason = checked.empty_reason
    }
    const carries =
      source.local ||
      entry.empty_until !== undefined ||
      Object.keys(entry.spent).length > 0 ||
      Object.keys(entry.unknown_runs_by_host).length > 0
    if (carries) {
      entries.push(entry)
    }
  }
  return { entries, dropped }
}

/** Each host gets the other hosts' entries for the organizations it has itself. Pure. */
export function planGrazrPoolMerge(sources: readonly GrazrPoolMergeSource[]): GrazrPoolMergePlan {
  const problems = new Map<string, GrazrPoolMergeProblem[]>()
  const addProblem = (hostKey: string, problem: GrazrPoolMergeProblem): void => {
    problems.set(hostKey, [...(problems.get(hostKey) ?? []), problem])
  }
  const hostIds = ownHostIds(sources, addProblem)
  const sanitized: Sanitized[] = sources.map((source) => {
    const { entries, dropped } = sanitize(source, hostIds.get(source.hostKey) ?? null)
    if (dropped.length > 0) {
      const labels = dropped.filter((label) => GrazrPoolLabelSchema.safeParse(label).success)
      addProblem(source.hostKey, { kind: 'malformed', labels })
    }
    return { hostKey: source.hostKey, entries }
  })
  const documents = new Map<string, GrazrPoolMergeDocument>()
  for (const target of sources) {
    const held: readonly GrazrPoolOrganizationIdentity[] = target.organizations
    const organizations = sanitized
      .filter((from) => from.hostKey !== target.hostKey)
      .flatMap((from) =>
        from.entries.filter((entry) =>
          held.some((organization) => sameGrazrPoolOrganization(entry, organization))
        )
      )
    if (organizations.length > 0) {
      documents.set(target.hostKey, { grazr_org_merge: 1, organizations })
    }
  }
  return { documents, problems }
}
