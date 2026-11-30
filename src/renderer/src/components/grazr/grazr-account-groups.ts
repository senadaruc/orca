import type { GrazrHostRef } from '../../../../shared/grazr-host'
import { isGrazrPoolHost, type GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import { grazrOrderWithout } from '../../../../shared/grazr-rotation-membership'
import type { GrazrRotationRow } from '../../../../shared/grazr-rotation-view'
import type { GrazrStatusReport } from '../../../../shared/grazr-status-report'

// The plugin panel's list face: accounts grouped by sign-in e-mail, each sign-in's API organizations under its plans.

/** Why the engine would refuse: Claude is signed in to it, or nothing would be left to rotate to. */
export type GrazrAccountRefusal = 'active' | 'last-in-rotation'

export type GrazrAccountCard = GrazrRotationRow & {
  /** "Imperum · Team 5x", "Ultra": the organization and plan, else the account name. */
  title: string
  parked: boolean
  missing: boolean
  disableRefusal: GrazrAccountRefusal | null
  deleteRefusal: GrazrAccountRefusal | null
}

export type GrazrAccountGroup = {
  key: string
  /** The sign-in's e-mail; null for an account without one. */
  email: string | null
  label: string
  cards: GrazrAccountCard[]
  organizations: GrazrPoolOrganizationView[]
}

// The plugin's orgLabel: a named organization and the plan, with the default "<name>'s Organization" left out.
export function grazrAccountCardTitle(
  row: Pick<GrazrRotationRow, 'name' | 'email' | 'organization' | 'plan'>
): string {
  const defaults = [row.name, row.email].flatMap((who) => (who ? [`${who}'s Organization`] : []))
  const organization =
    row.organization && !defaults.includes(row.organization) ? row.organization : null
  return [organization, row.plan].filter(Boolean).join(' · ') || row.name
}

// The panel's ranking: the active account, then those the engine could swap to, then the spent ones, then the rest.
// The sort is stable, so ties keep rotation order.
function rankOf(card: GrazrAccountCard): number {
  if (card.isActive) {
    return 0
  }
  if (!card.parked || card.missing || card.blocked !== null || card.disabled) {
    return 3
  }
  return card.status === 'spent' ? 2 : 1
}

const groupKey = (card: GrazrAccountCard): string =>
  card.email ? `email:${card.email.toLowerCase()}` : `name:${card.name}`

// The account an organization is linked to: its member on this host names the account, else its account name does.
function linkedAccountName(
  organization: GrazrPoolOrganizationView,
  report: GrazrStatusReport,
  host: GrazrHostRef
): string | null {
  const member = organization.hosts.find((held) => isGrazrPoolHost(held, host))
  if (member !== undefined) {
    return report.accounts.find((account) => account.id === member.accountId)?.name ?? null
  }
  return report.accounts.find((account) => account.name === organization.accountName)?.name ?? null
}

export function grazrAccountGroups(
  rows: readonly GrazrRotationRow[],
  report: GrazrStatusReport,
  organizations: readonly GrazrPoolOrganizationView[],
  host: GrazrHostRef
): { groups: GrazrAccountGroup[]; linkedKeys: ReadonlySet<string> } {
  const records = new Map(report.accounts.map((account) => [account.name, account]))
  // The engine refuses to empty a non-empty ACCOUNTS by a removal; an empty one means every account.
  const lastInRotation = (row: GrazrRotationRow): boolean =>
    !row.disabled && grazrOrderWithout(report, row.name) === null
  const cards = rows
    .map((row): GrazrAccountCard => ({
      ...row,
      title: grazrAccountCardTitle(row),
      parked: records.get(row.name)?.parked === true,
      missing: !records.has(row.name),
      disableRefusal: lastInRotation(row) ? 'last-in-rotation' : null,
      deleteRefusal: row.isActive
        ? 'active'
        : report.order.length > 0 && lastInRotation(row)
          ? 'last-in-rotation'
          : null
    }))
    .sort((a, b) => rankOf(a) - rankOf(b))
  const groups = new Map<string, GrazrAccountGroup>()
  for (const card of cards) {
    const key = groupKey(card)
    const group = groups.get(key)
    if (group) {
      group.cards.push(card)
      continue
    }
    groups.set(key, {
      key,
      email: card.email,
      label: card.email ?? card.name,
      cards: [card],
      organizations: []
    })
  }
  const linkedKeys = new Set<string>()
  for (const organization of organizations) {
    const name = linkedAccountName(organization, report, host)
    const card = name === null ? undefined : cards.find((candidate) => candidate.name === name)
    if (card !== undefined) {
      groups.get(groupKey(card))?.organizations.push(organization)
      linkedKeys.add(organization.key)
    }
  }
  return { groups: [...groups.values()], linkedKeys }
}
