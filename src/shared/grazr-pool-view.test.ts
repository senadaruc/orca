import { describe, expect, it } from 'vitest'
import type { GrazrHostRef } from './grazr-host'
import { buildGrazrPoolView, type GrazrPoolHostReading } from './grazr-pool-view'
import type { GrazrPool, GrazrPoolOrganization } from './grazr-status-report'

const NOW = Date.parse('2026-11-27T12:00:00Z')

function organization(
  fields: Pick<GrazrPoolOrganization, 'id' | 'label' | 'organization_id' | 'fingerprint'> &
    Partial<GrazrPoolOrganization>
): GrazrPoolOrganization {
  return {
    account_id: null,
    account_name: null,
    grant_usd: 200,
    reserve_usd: 10,
    renews_day: 14,
    cycle_start: '2026-11-14',
    renews_at: '2026-12-14',
    spent_usd: 0,
    spent_by_host: {},
    unknown_runs: 0,
    unknown_runs_by_host: {},
    remaining_usd: 200,
    state: 'ready',
    empty_until: null,
    empty_reason: null,
    key: { present: true, store: 'keychain', fingerprint: fields.fingerprint, stored_at: null },
    last_run_at: null,
    reconciled_at: null,
    updated_at: null,
    settings_updated_at: null,
    auto_reload_attested_at: null,
    active: false,
    merge: null,
    ...fields
  }
}

const poolOf = (organizations: GrazrPoolOrganization[]): GrazrPool => ({
  host_id: null,
  cli_installed: true,
  total_grant_usd: 0,
  total_remaining_usd: 0,
  usable_here_usd: 0,
  organizations,
  api_mode: null
})

const LOCAL: GrazrHostRef = { kind: 'local' }
const BOX: GrazrHostRef = { kind: 'ssh', sshTargetId: 'box' }
const DOWN: GrazrHostRef = { kind: 'ssh', sshTargetId: 'down' }

function reading(
  hostKey: string,
  host: GrazrHostRef,
  value: GrazrPoolHostReading['reading']
): GrazrPoolHostReading {
  return {
    hostKey,
    hostLabel: hostKey,
    host,
    local: host.kind === 'local',
    reading: value,
    mergeProblem: null
  }
}

describe('buildGrazrPoolView', () => {
  it("lists each organization once, with this computer's figures and the worst state", () => {
    const view = buildGrazrPoolView(
      [
        reading('box', BOX, {
          kind: 'pool',
          version: '0.4.7+fork.19',
          pool: poolOf([
            organization({
              id: 'b1',
              label: 'home-2',
              organization_id: 'org-home',
              fingerprint: '8c06b9f0',
              remaining_usd: 180,
              state: 'low',
              unknown_runs: 2
            }),
            organization({
              id: 'b2',
              label: 'work',
              organization_id: null,
              fingerprint: '2b822d5a',
              grant_usd: 100,
              remaining_usd: 42.1,
              state: 'no_key',
              key: { present: false, store: null, fingerprint: '2b822d5a', stored_at: null }
            })
          ])
        }),
        reading('local', LOCAL, {
          kind: 'pool',
          version: '0.4.7+fork.19',
          pool: poolOf([
            organization({
              id: 'a1',
              label: 'home',
              organization_id: 'org-home',
              fingerprint: '8c06b9f0',
              remaining_usd: 187.5,
              reconciled_at: '2026-11-27T11:00:00Z'
            }),
            organization({
              id: 'a2',
              label: 'work',
              organization_id: 'org-work',
              fingerprint: '2b822d5a',
              grant_usd: 100,
              remaining_usd: 42.1,
              state: 'empty'
            })
          ])
        })
      ],
      NOW
    )

    expect(
      view.organizations.map((entry) => ({
        key: entry.key,
        label: entry.label,
        remaining: entry.remainingUsd,
        state: entry.state,
        unknownRuns: entry.unknownRuns,
        reconciledAgeMs: entry.reconciledAgeMs,
        figuresDiffer: entry.figuresDiffer,
        hosts: entry.hosts.map((host) => [host.hostKey, host.label, host.keyPresent])
      }))
    ).toEqual([
      {
        key: 'org-home',
        label: 'home',
        remaining: 187.5,
        state: 'low',
        unknownRuns: 2,
        reconciledAgeMs: 3_600_000,
        figuresDiffer: true,
        hosts: [
          ['local', 'home', true],
          ['box', 'home-2', true]
        ]
      },
      {
        key: 'org-work',
        label: 'work',
        remaining: 42.1,
        state: 'empty',
        unknownRuns: 0,
        reconciledAgeMs: null,
        figuresDiffer: false,
        hosts: [
          ['local', 'work', true],
          ['box', 'work', false]
        ]
      }
    ])
    expect(view.totals).toEqual({ grantUsd: 300, remainingUsd: 229.6, uncertain: true })
  })

  it('leaves a disabled organization out of the totals and calls a host that could not be read uncertain', () => {
    const view = buildGrazrPoolView(
      [
        reading('local', LOCAL, {
          kind: 'pool',
          version: '0.4.7+fork.19',
          pool: poolOf([
            organization({
              id: 'a1',
              label: 'home',
              organization_id: 'org-home',
              fingerprint: 'aa'
            }),
            organization({
              id: 'a2',
              label: 'spare',
              organization_id: 'org-spare',
              fingerprint: 'bb',
              state: 'disabled'
            })
          ])
        }),
        reading('down', DOWN, { kind: 'unreachable', message: 'Could not reach the host: timeout' })
      ],
      NOW
    )

    expect(view.organizations.map((entry) => [entry.label, entry.state])).toEqual([
      ['home', 'ready'],
      ['spare', 'disabled']
    ])
    expect(view.hosts.map((host) => [host.hostKey, host.status])).toEqual([
      ['local', 'pool'],
      ['down', 'unreachable']
    ])
    expect(view.totals).toEqual({ grantUsd: 200, remainingUsd: 200, uncertain: true })
  })
})
