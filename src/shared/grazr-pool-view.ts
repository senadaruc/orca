import { grazrHostKey, type GrazrHostRef } from './grazr-host'
import type {
  GrazrApiMode,
  GrazrPool,
  GrazrPoolOrganization,
  GrazrPoolState
} from './grazr-status-report'

// The credit pool across this computer and the hosts Orca reaches: one row per organization,
// however many hosts hold it, and the totals.

/** One host as the main process read it for the pool. */
export type GrazrPoolHostReading = {
  hostKey: string
  hostLabel: string
  host: GrazrHostRef
  local: boolean
  reading:
    | { kind: 'pool'; version: string | null; pool: GrazrPool | null }
    | { kind: 'too-old'; version: string | null }
    | { kind: 'unreachable'; message: string }
  /** Why the last merge push to this host failed, until one succeeds. */
  mergeProblem: string | null
}

export type GrazrPoolHostRef = { hostKey: string; hostLabel: string; host: GrazrHostRef }

/** An organization as one host has it. Its label is that host's own name for it, so set and
 *  remove on that host take this label. */
export type GrazrPoolOrganizationHost = GrazrPoolHostRef & {
  /** That host's engine id for the organization. */
  id: string
  label: string
  /** That host's account the organization is linked to. */
  accountId: string | null
  keyPresent: boolean
  keyStore: string | null
  state: GrazrPoolState
  remainingUsd: number
  /** API mode on that host has interactive sessions on this organization. */
  active: boolean
  /** Someone confirmed it has no purchased credits and auto-reload is off. */
  attested: boolean
}

export type GrazrPoolOrganizationView = {
  /** Stable across hosts: the organization id, else the key's fingerprint. */
  key: string
  organizationId: string | null
  fingerprint: string | null
  label: string
  accountName: string | null
  grantUsd: number
  /** One host's figure, never a sum: this computer's when it has the organization, else the
   *  first host's. After a merge round every host reports the same. */
  remainingUsd: number
  reserveUsd: number
  renewsAt: string | null
  emptyUntil: string | null
  /** Worst state wins when hosts disagree before a merge round: among the hosts that report a
   *  credit state, overdrawn > empty > low > ready, since a merge only lowers what is left. A host
   *  without the key or with the organization disabled says nothing about its credit; only when
   *  no host reports a credit state is it unknown, else disabled, else no_key. */
  state: GrazrPoolState
  /** The most any host counts in the current cycle. */
  unknownRuns: number
  /** The latest correction any host has. */
  reconciledAt: string | null
  reconciledAgeMs: number | null
  /** The hosts report different remaining figures: a merge round has not caught up yet. */
  figuresDiffer: boolean
  hosts: GrazrPoolOrganizationHost[]
}

export type GrazrPoolHostView = GrazrPoolHostRef & {
  local: boolean
  /** pool: the engine has organizations; empty: it runs the pool with none; too-old: its engine
   *  predates the pool; unreachable: it could not be read. */
  status: 'pool' | 'empty' | 'too-old' | 'unreachable'
  version: string | null
  cliInstalled: boolean
  message: string | null
  mergeProblem: string | null
  /** Null when the host's engine reports no API mode: it predates it, or it has no pool. */
  apiMode: GrazrApiMode | null
}

/** Whether a pool host is the one a dialog shows, which may name it by another kind of ref. */
export function isGrazrPoolHost(candidate: GrazrPoolHostRef, host: GrazrHostRef): boolean {
  const key = grazrHostKey(host)
  return candidate.hostKey === key || grazrHostKey(candidate.host) === key
}

export type GrazrPoolView = {
  organizations: GrazrPoolOrganizationView[]
  hosts: GrazrPoolHostView[]
  totals: {
    /** Over organizations that are not disabled, as the engine totals its own. */
    grantUsd: number
    remainingUsd: number
    /** Runs of unknown cost, or a host that could not be read or predates the pool. */
    uncertain: boolean
  }
}

const CREDIT_RANK: Partial<Record<GrazrPoolState, number>> = {
  ready: 0,
  low: 1,
  empty: 2,
  overdrawn: 3
}

const cents = (usd: number): number => Math.round(usd * 100)

type Group = { members: { reading: GrazrPoolHostReading; organization: GrazrPoolOrganization }[] }

export type GrazrPoolOrganizationIdentity = Pick<
  GrazrPoolOrganization,
  'organization_id' | 'fingerprint'
>

/** As the engine's orgs.match: the organization id when both know one, else the fingerprint,
 *  unless the two name different organization ids. */
export function sameGrazrPoolOrganization(
  a: GrazrPoolOrganizationIdentity,
  b: GrazrPoolOrganizationIdentity
): boolean {
  if (a.organization_id !== null && b.organization_id !== null) {
    return a.organization_id === b.organization_id
  }
  return a.fingerprint !== null && a.fingerprint === b.fingerprint
}

function stateOf(states: GrazrPoolState[]): GrazrPoolState {
  const credit = states.filter((state) => CREDIT_RANK[state] !== undefined)
  if (credit.length > 0) {
    return credit.reduce((worst, state) =>
      (CREDIT_RANK[state] ?? 0) > (CREDIT_RANK[worst] ?? 0) ? state : worst
    )
  }
  for (const fallback of ['unknown', 'disabled'] as const) {
    if (states.includes(fallback)) {
      return fallback
    }
  }
  return 'no_key'
}

const latest = (times: (string | null)[]): string | null =>
  times.reduce<string | null>((newest, time) => {
    if (time === null || Number.isNaN(Date.parse(time))) {
      return newest
    }
    return newest === null || Date.parse(time) > Date.parse(newest) ? time : newest
  }, null)

function organizationView(group: Group, nowMs: number): GrazrPoolOrganizationView {
  const preferred = group.members[0].organization
  const all = group.members.map((member) => member.organization)
  const reconciledAt = latest(all.map((organization) => organization.reconciled_at))
  const organizationId = all.find((organization) => organization.organization_id)?.organization_id
  const fingerprint = all.find((organization) => organization.fingerprint)?.fingerprint ?? null
  return {
    key: organizationId ?? `fingerprint:${fingerprint ?? preferred.id}`,
    organizationId: organizationId ?? null,
    fingerprint,
    label: preferred.label,
    accountName:
      preferred.account_name ??
      all.find((organization) => organization.account_name)?.account_name ??
      null,
    grantUsd: preferred.grant_usd,
    remainingUsd: preferred.remaining_usd,
    reserveUsd: preferred.reserve_usd,
    renewsAt: preferred.renews_at,
    emptyUntil: latest(all.map((organization) => organization.empty_until)),
    state: stateOf(all.map((organization) => organization.state)),
    unknownRuns: Math.max(...all.map((organization) => organization.unknown_runs)),
    reconciledAt,
    reconciledAgeMs: reconciledAt === null ? null : Math.max(0, nowMs - Date.parse(reconciledAt)),
    figuresDiffer: new Set(all.map((organization) => cents(organization.remaining_usd))).size > 1,
    hosts: group.members.map(({ reading, organization }) => ({
      hostKey: reading.hostKey,
      hostLabel: reading.hostLabel,
      host: reading.host,
      id: organization.id,
      label: organization.label,
      accountId: organization.account_id,
      keyPresent: organization.key.present,
      keyStore: organization.key.store,
      state: organization.state,
      remainingUsd: organization.remaining_usd,
      active: organization.active,
      attested: organization.auto_reload_attested_at !== null
    }))
  }
}

function hostView(reading: GrazrPoolHostReading): GrazrPoolHostView {
  const base = {
    hostKey: reading.hostKey,
    hostLabel: reading.hostLabel,
    host: reading.host,
    local: reading.local,
    mergeProblem: reading.mergeProblem
  }
  switch (reading.reading.kind) {
    case 'pool': {
      const { pool, version } = reading.reading
      return {
        ...base,
        status: pool !== null && pool.organizations.length > 0 ? 'pool' : 'empty',
        version,
        cliInstalled: pool?.cli_installed ?? false,
        message: null,
        apiMode: pool?.api_mode ?? null
      }
    }
    case 'too-old':
      return {
        ...base,
        status: 'too-old',
        version: reading.reading.version,
        cliInstalled: false,
        message: null,
        apiMode: null
      }
    case 'unreachable':
      return {
        ...base,
        status: 'unreachable',
        version: null,
        cliInstalled: false,
        message: reading.reading.message,
        apiMode: null
      }
  }
}

/** One list of organizations from every host's pool, this computer's first. */
export function buildGrazrPoolView(
  readings: readonly GrazrPoolHostReading[],
  nowMs: number
): GrazrPoolView {
  const ordered = [...readings].sort((a, b) => Number(b.local) - Number(a.local))
  const groups: Group[] = []
  for (const reading of ordered) {
    if (reading.reading.kind !== 'pool') {
      continue
    }
    for (const organization of reading.reading.pool?.organizations ?? []) {
      const group = groups.find((candidate) =>
        candidate.members.some((member) =>
          sameGrazrPoolOrganization(member.organization, organization)
        )
      )
      if (group) {
        group.members.push({ reading, organization })
      } else {
        groups.push({ members: [{ reading, organization }] })
      }
    }
  }
  const organizations = groups.map((group) => organizationView(group, nowMs))
  const counted = organizations.filter((organization) => organization.state !== 'disabled')
  const hosts = ordered.map(hostView)
  return {
    organizations,
    hosts,
    totals: {
      grantUsd: counted.reduce((sum, organization) => sum + cents(organization.grantUsd), 0) / 100,
      remainingUsd:
        counted.reduce(
          (sum, organization) => sum + Math.max(0, cents(organization.remainingUsd)),
          0
        ) / 100,
      uncertain:
        organizations.some((organization) => organization.unknownRuns > 0) ||
        hosts.some((host) => host.status === 'too-old' || host.status === 'unreachable')
    }
  }
}
