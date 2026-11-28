import { describe, expect, it } from 'vitest'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import { buildGrazrRotationView } from '../../../../shared/grazr-rotation-view'
import {
  parseGrazrStatusReport,
  type GrazrStatusReport
} from '../../../../shared/grazr-status-report'
import { grazrAccountGroups } from './grazr-account-groups'

const NOW = new Date('2026-11-28T10:00:00Z')
const weekly = (remaining: number) => ({
  kind: 'weekly_all',
  scope: null,
  group: 'weekly',
  remaining,
  resets_at: '2026-12-01T10:00:00Z'
})

const parsed = parseGrazrStatusReport(
  JSON.stringify({
    active: { id: 'b', name: 'b@x.com' },
    order: ['a@x.com', 'a@x.com:team', 'b@x.com'],
    settings: { thresholds: { session: 15, weekly: 20 } },
    accounts: [
      {
        id: 'a',
        name: 'a@x.com',
        email: 'a@x.com',
        organization: "a@x.com's Organization",
        plan: { type: 'claude_max', tier: 'default_claude_max_20x' },
        parked: true,
        snapshot: [weekly(0)]
      },
      {
        id: 't',
        name: 'a@x.com:team',
        email: 'A@X.com',
        organization: 'Acme',
        plan: { type: 'claude_team', seat_tier: 'team_5x' },
        parked: true,
        snapshot: [weekly(80)]
      },
      { id: 'b', name: 'b@x.com', email: 'b@x.com', snapshot: [weekly(60)] }
    ]
  })
)
if (parsed === null) {
  throw new Error('the report fixture does not parse')
}
const report: GrazrStatusReport = parsed

function organization(
  key: string,
  member: { hostKey: string; accountId: string | null },
  accountName: string | null = null
): GrazrPoolOrganizationView {
  const host: GrazrHostRef =
    member.hostKey === 'local' ? { kind: 'local' } : { kind: 'ssh', sshTargetId: 'box' }
  return {
    key,
    organizationId: key,
    fingerprint: null,
    label: key,
    accountName,
    grantUsd: 200,
    remainingUsd: 200,
    reserveUsd: 0,
    renewsAt: null,
    emptyUntil: null,
    state: 'ready',
    unknownRuns: 0,
    reconciledAt: null,
    reconciledAgeMs: null,
    figuresDiffer: false,
    hosts: [
      {
        ...member,
        hostLabel: member.hostKey,
        host,
        id: key,
        label: key,
        keyPresent: true,
        keyStore: null,
        state: 'ready',
        remainingUsd: 200,
        active: false,
        attested: true
      }
    ]
  }
}

describe('grazrAccountGroups', () => {
  const rows = buildGrazrRotationView(report, 'weekly', NOW).rows

  it('groups by e-mail whatever its case, active first, spent plans after the usable ones', () => {
    const { groups } = grazrAccountGroups(rows, report, [], { kind: 'local' })
    expect(groups.map((g) => [g.label, g.cards.map((c) => c.title)])).toEqual([
      ['b@x.com', ['b@x.com']],
      ['A@X.com', ['Acme · Team 5x', 'Ultra']]
    ])
  })

  it("puts an organization under the account its member on this host names, else under its account's name", () => {
    const { groups, linkedKeys } = grazrAccountGroups(
      rows,
      report,
      [
        organization('here', { hostKey: 'local', accountId: 'a' }),
        organization('elsewhere', { hostKey: 'ssh:box', accountId: 'z' }, 'b@x.com'),
        organization('unlinked', { hostKey: 'local', accountId: null }, 'b@x.com')
      ],
      { kind: 'local' }
    )
    expect(groups.map((g) => g.organizations.map((o) => o.key))).toEqual([['elsewhere'], ['here']])
    expect([...linkedKeys].sort()).toEqual(['elsewhere', 'here'])
  })
})
