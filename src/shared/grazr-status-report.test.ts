import { describe, expect, it } from 'vitest'
import { grazrPlanLabel, parseGrazrStatusReport } from './grazr-status-report'

// `status --json` of a 0.4.7+fork.19 engine in a throwaway state dir: two organizations imported
// with --store file, one corrected by hand and marked empty.
const ENGINE_POOL_REPORT = {
  pool: {
    cli_installed: false,
    host_id: 'b1996aac6d23ab6a',
    organizations: [
      {
        account_id: null,
        account_name: null,
        auto_reload_attested_at: '2026-11-20T09:00:00Z',
        cycle_start: '2026-11-14',
        empty_reason: null,
        empty_until: null,
        fingerprint: '8c06b9f0',
        grant_usd: 200,
        id: '0123456789abcdef',
        key: {
          fingerprint: '8c06b9f0',
          present: true,
          store: 'file',
          stored_at: '2026-11-27T22:51:04.292510Z'
        },
        label: 'home',
        last_run_at: null,
        merge: {
          adjust_usd: 0,
          empty_reason: null,
          empty_until: null,
          fingerprint: '8c06b9f0',
          grant_usd: 200,
          organization_id: 'org-home-1',
          reconciled_at: null,
          renews_day: 14,
          settings_updated_at: '2026-11-20T09:00:00Z',
          spent: {
            '2026-11-14': {
              otherhost01: 12.5
            }
          },
          unknown_runs_by_host: {
            '2026-11-14': {
              otherhost01: 1
            }
          }
        },
        organization_id: 'org-home-1',
        reconciled_at: null,
        remaining_usd: 187.5,
        renews_at: '2026-12-14',
        renews_day: 14,
        reserve_usd: 10,
        settings_updated_at: '2026-11-20T09:00:00Z',
        spent_by_host: {
          otherhost01: 12.5
        },
        spent_usd: 12.5,
        state: 'ready',
        unknown_runs: 1,
        unknown_runs_by_host: {
          otherhost01: 1
        },
        updated_at: '2026-11-27T22:51:04.292510Z'
      },
      {
        account_id: null,
        account_name: null,
        auto_reload_attested_at: null,
        cycle_start: '2026-11-01',
        empty_reason: 'marked by hand',
        empty_until: '2026-12-01T00:00:00Z',
        fingerprint: '2b822d5a',
        grant_usd: 100,
        id: 'fedcba9876543210',
        key: {
          fingerprint: '2b822d5a',
          present: true,
          store: 'file',
          stored_at: '2026-11-27T22:51:04.292510Z'
        },
        label: 'work',
        last_run_at: null,
        merge: {
          adjust_usd: -57.9,
          empty_reason: 'marked by hand',
          empty_until: '2026-12-01T00:00:00Z',
          fingerprint: '2b822d5a',
          grant_usd: 100,
          organization_id: null,
          reconciled_at: '2026-11-27T22:51:04.294413Z',
          renews_day: 1,
          settings_updated_at: null,
          spent: {},
          unknown_runs_by_host: {}
        },
        organization_id: null,
        reconciled_at: '2026-11-27T22:51:04.294413Z',
        remaining_usd: 42.1,
        renews_at: '2026-12-01',
        renews_day: 1,
        reserve_usd: 5,
        settings_updated_at: null,
        spent_by_host: {},
        spent_usd: 0,
        state: 'empty',
        unknown_runs: 0,
        unknown_runs_by_host: {},
        updated_at: '2026-11-27T22:51:04.295640Z'
      }
    ],
    total_grant_usd: 300,
    total_remaining_usd: 229.6,
    usable_here_usd: 177.5
  },
  version: '0.4.7+fork.19'
}

describe('parseGrazrStatusReport', () => {
  it('returns null when the text is not a JSON object', () => {
    expect(parseGrazrStatusReport('')).toBeNull()
    expect(parseGrazrStatusReport('not json')).toBeNull()
    expect(parseGrazrStatusReport('[]')).toBeNull()
    expect(parseGrazrStatusReport('null')).toBeNull()
  })

  it('fills every missing field with its empty value', () => {
    expect(parseGrazrStatusReport('{}')).toEqual({
      version: null,
      installed: null,
      managed_profile: false,
      connection: { statusline: null, failure_hook: null, foreign: null },
      active: null,
      accounts: [],
      order: [],
      changed_at: null,
      settings: { enabled: false, model_limits: false, thresholds: { session: 0, weekly: 0 } },
      pool: null
    })
  })

  it('reads the credit pool exactly as the engine reports it, ignoring fields it does not know', () => {
    const report = parseGrazrStatusReport(JSON.stringify(ENGINE_POOL_REPORT))
    // A fork.19 engine predates API mode: no organization is active and there is no api_mode.
    const expected = {
      ...ENGINE_POOL_REPORT.pool,
      organizations: ENGINE_POOL_REPORT.pool.organizations.map((o) => ({ ...o, active: false })),
      api_mode: null
    }
    expect(report?.pool).toEqual(expected)
    const [home, work] = ENGINE_POOL_REPORT.pool.organizations
    const withExtras = {
      pool: {
        ...ENGINE_POOL_REPORT.pool,
        future_total: 1,
        organizations: [{ ...home, future_field: 'x' }, work]
      }
    }
    expect(parseGrazrStatusReport(JSON.stringify(withExtras))?.pool).toEqual(expected)
  })

  it('reads API mode and the active organization of a fork.23 engine', () => {
    const [home, work] = ENGINE_POOL_REPORT.pool.organizations
    // pool.api_mode as the engine's own test_the_shape_of_pool_api_mode pins it.
    const apiMode = {
      enabled: true,
      since: '2026-11-28T08:00:00+00:00',
      active: { id: home.id, label: 'home' },
      next: { id: work.id, label: 'work' },
      on_exhausted: 'stop',
      entered_by: 'user',
      allow_unattested: false,
      skipped_unattested: [{ id: work.id, label: 'work' }],
      helper_installed: true,
      paused_subscription_rotation: true
    }
    const report = parseGrazrStatusReport(
      JSON.stringify({
        pool: {
          ...ENGINE_POOL_REPORT.pool,
          organizations: [
            { ...home, active: true },
            { ...work, active: false }
          ],
          api_mode: apiMode
        }
      })
    )
    expect(report?.pool?.api_mode).toEqual(apiMode)
    expect(report?.pool?.organizations.map((o) => o.active)).toEqual([true, false])
  })

  it("reads Claude Code's unused-reset note per account, null when the engine sends none", () => {
    const report = parseGrazrStatusReport(
      JSON.stringify({
        accounts: [
          {
            id: 'a',
            name: 'a',
            unused_reset: { holds: true, checked_at: 1700000000, valid_until: 1700259200 }
          },
          { id: 'b', name: 'b', unused_reset: { holds: false } },
          { id: 'c', name: 'c', unused_reset: null },
          { id: 'd', name: 'd' },
          { id: 'e', name: 'e', unused_reset: { holds: 'yes' } }
        ]
      })
    )
    expect(report?.accounts.map((account) => account.unused_reset)).toEqual([
      { holds: true },
      { holds: false },
      null,
      null,
      null
    ])
  })

  it('reads each account plan, organization and reading time, absent on an older engine', () => {
    const report = parseGrazrStatusReport(
      JSON.stringify({
        changed_at: 1700000000.5,
        accounts: [
          {
            id: 'a',
            name: 'a',
            organization: "a's Organization",
            plan: { type: 'claude_max', tier: 'default_claude_max_20x', seat_tier: null },
            updated: 1699999000
          },
          { id: 'b', name: 'b', plan: { tier: 'no type' } }
        ]
      })
    )
    expect(report?.changed_at).toBe(1700000000.5)
    expect(report?.accounts[0]).toMatchObject({
      organization: "a's Organization",
      plan: { type: 'claude_max', tier: 'default_claude_max_20x', seat_tier: null },
      updated: 1699999000
    })
    expect(report?.accounts[1]).toMatchObject({ organization: null, plan: null, updated: null })
  })

  it('labels a plan with its multiplier, the seat tier before the organization tier', () => {
    expect(grazrPlanLabel({ type: 'claude_pro', tier: null, seat_tier: null })).toBe('Pro')
    expect(
      grazrPlanLabel({ type: 'claude_max', tier: 'default_claude_max_20x', seat_tier: null })
    ).toBe('Ultra')
    expect(
      grazrPlanLabel({ type: 'claude_max', tier: null, seat_tier: 'default_claude_max_20x' })
    ).toBe('Ultra')
    expect(grazrPlanLabel({ type: 'claude_ultra', tier: null, seat_tier: null })).toBe('Ultra')
    expect(
      grazrPlanLabel({ type: 'claude_max', tier: 'default_claude_max_5x', seat_tier: null })
    ).toBe('Max 5x')
    expect(
      grazrPlanLabel({
        type: 'claude_team',
        tier: 'default_claude_team_10x',
        seat_tier: 'default_claude_max_5x'
      })
    ).toBe('Team 5x')
    expect(grazrPlanLabel({ type: 'claude_free_trial', tier: 'x', seat_tier: null })).toBe(
      'Free Trial'
    )
  })

  it('reads a managed profile given as a config path, a flag, or null as a boolean', () => {
    expect(
      parseGrazrStatusReport('{"managed_profile": "/Users/a/.config/orca-grazr/managed.json"}')
        ?.managed_profile
    ).toBe(true)
    expect(parseGrazrStatusReport('{"managed_profile": true}')?.managed_profile).toBe(true)
    expect(parseGrazrStatusReport('{"managed_profile": ""}')?.managed_profile).toBe(false)
    expect(parseGrazrStatusReport('{"managed_profile": null}')?.managed_profile).toBe(false)
    expect(parseGrazrStatusReport('{"managed_profile": 3}')?.managed_profile).toBe(false)
  })

  it('keeps a reported installed flag and leaves an unreported one null', () => {
    expect(parseGrazrStatusReport('{"installed": false}')?.installed).toBe(false)
    expect(parseGrazrStatusReport('{"installed": true}')?.installed).toBe(true)
    expect(parseGrazrStatusReport('{}')?.installed).toBeNull()
  })

  it('fills a missing threshold with zero and ignores fields it does not know', () => {
    const report = parseGrazrStatusReport(
      '{"surprise": "x", "settings": {"enabled": true, "future_knob": 1, "thresholds": {"session": 15}}}'
    )
    expect(report?.settings).toEqual({
      enabled: true,
      model_limits: false,
      thresholds: { session: 15, weekly: 0 }
    })
    expect(report).not.toHaveProperty('surprise')
  })

  it('drops accounts without an id and order entries that are not strings', () => {
    const report = parseGrazrStatusReport(
      JSON.stringify({
        accounts: [{ id: 'a', name: 'a' }, { name: 'no id' }, 'junk', null],
        order: ['a', 7, 'b']
      })
    )
    expect(report?.accounts.map((a) => a.id)).toEqual(['a'])
    expect(report?.order).toEqual(['a', 'b'])
  })

  it('reads a snapshot entry with a non-numeric remaining or reset as absent, and drops non-object entries', () => {
    const report = parseGrazrStatusReport(
      JSON.stringify({
        accounts: [
          {
            id: 'a',
            name: 'a',
            snapshot: [
              'junk',
              { kind: 'session', scope: null, group: 'session', remaining: 'lots', resets_at: 7 }
            ]
          }
        ]
      })
    )
    expect(report?.accounts[0]?.snapshot).toEqual([
      { kind: 'session', scope: null, group: 'session', remaining: null, resets_at: null }
    ])
  })

  it('reads an unread account snapshot as null, not as an empty list', () => {
    const report = parseGrazrStatusReport(
      '{"accounts": [{"id": "a", "name": "a", "snapshot": null}]}'
    )
    expect(report?.accounts[0]?.snapshot).toBeNull()
  })

  it('treats an active login without an id as nobody being logged in', () => {
    expect(parseGrazrStatusReport('{"active": {"name": "a"}}')?.active).toBeNull()
    expect(parseGrazrStatusReport('{"active": {"id": "a", "name": "a"}}')?.active).toEqual({
      id: 'a',
      name: 'a'
    })
  })
})
