import { describe, expect, it } from 'vitest'
import { planGrazrPoolMerge, type GrazrPoolMergeSource } from './grazr-pool-ledger-merge'

const LOCAL_ID = '1a2b3c4d5e6f7a8b'
const REMOTE_ID = '9f8e7d6c5b4a3921'
const OTHER_ID = '0f1e2d3c4b5a6978'
const CYCLE = '2026-11-14'
const HOME = { organization_id: 'org-home-1', fingerprint: '8c06b9f0' }
const WORK = { organization_id: null, fingerprint: '2b822d5a' }

const entry = (
  identity: { organization_id: string | null; fingerprint: string },
  fields: Record<string, unknown> = {}
) => ({
  ...identity,
  spent: {},
  unknown_runs_by_host: {},
  adjust_usd: 0,
  reconciled_at: null,
  empty_until: null,
  empty_reason: null,
  grant_usd: 100,
  renews_day: 14,
  settings_updated_at: '2026-11-01T09:00:00Z',
  ...fields
})

const organization = (
  label: string,
  identity: typeof HOME | typeof WORK,
  merge: Record<string, unknown>
) => ({ label, ...identity, key: { present: true }, merge })

const host = (
  hostKey: string,
  local: boolean,
  hostId: string | null,
  organizations: GrazrPoolMergeSource['organizations']
): GrazrPoolMergeSource => ({ hostKey, hostLabel: hostKey, local, hostId, organizations })

describe('planGrazrPoolMerge', () => {
  const local = host('local', true, LOCAL_ID, [
    organization(
      'home',
      HOME,
      entry(HOME, {
        spent: { [CYCLE]: { [LOCAL_ID]: 12.5, [REMOTE_ID]: 1 } },
        adjust_usd: -57.9,
        reconciled_at: '2026-11-20T08:00:00.123456Z'
      })
    )
  ])
  const remote = host('remote', false, REMOTE_ID, [
    organization(
      'home-b',
      HOME,
      entry(HOME, {
        spent: { [CYCLE]: { [REMOTE_ID]: 3, [LOCAL_ID]: 999, [OTHER_ID]: 50 } },
        unknown_runs_by_host: { [CYCLE]: { [REMOTE_ID]: 1, [OTHER_ID]: 7 } },
        adjust_usd: 500,
        reconciled_at: '2099-01-01T00:00:00Z',
        grant_usd: 1,
        renews_day: 2,
        settings_updated_at: '2099-01-01T00:00:00Z',
        empty_until: '2026-12-14T00:00:00Z',
        empty_reason: 'credit balance too low',
        future_field: { kept: false }
      })
    )
  ])

  it("passes on only a remote host's own counts, never its settings", () => {
    expect(planGrazrPoolMerge([local, remote]).documents.get('local')).toEqual({
      grazr_org_merge: 1,
      organizations: [
        {
          ...HOME,
          spent: { [CYCLE]: { [REMOTE_ID]: 3 } },
          unknown_runs_by_host: { [CYCLE]: { [REMOTE_ID]: 1 } },
          empty_until: '2026-12-14T00:00:00Z',
          empty_reason: 'credit balance too low'
        }
      ]
    })
  })

  it("passes on this computer's settings with its own counts", () => {
    expect(planGrazrPoolMerge([local, remote]).documents.get('remote')).toEqual({
      grazr_org_merge: 1,
      organizations: [
        {
          ...HOME,
          spent: { [CYCLE]: { [LOCAL_ID]: 12.5 } },
          unknown_runs_by_host: {},
          adjust_usd: -57.9,
          reconciled_at: '2026-11-20T08:00:00.123456Z',
          grant_usd: 100,
          renews_day: 14,
          settings_updated_at: '2026-11-01T09:00:00Z'
        }
      ]
    })
  })

  it('drops a malformed or misattributed entry and names it as that host’s problem', () => {
    const plan = planGrazrPoolMerge([
      host('local', true, LOCAL_ID, [
        organization('home', HOME, entry(HOME)),
        organization('work', WORK, entry(WORK))
      ]),
      host('remote', false, REMOTE_ID, [
        organization('home-b', HOME, entry(HOME, { spent: { [CYCLE]: { [REMOTE_ID]: -5 } } })),
        organization('work-b', WORK, entry(HOME, { spent: { [CYCLE]: { [REMOTE_ID]: 2 } } }))
      ])
    ])
    expect(plan.documents.has('local')).toBe(false)
    expect(plan.problems.get('remote')).toEqual([
      { kind: 'malformed', labels: ['home-b', 'work-b'] }
    ])
  })

  it("takes a cloned host id's counts from this computer only", () => {
    const clone = host('clone', false, LOCAL_ID, [
      organization('home', HOME, entry(HOME, { spent: { [CYCLE]: { [LOCAL_ID]: 40 } } }))
    ])
    const other = host('other', false, OTHER_ID, [organization('home', HOME, entry(HOME))])
    const plan = planGrazrPoolMerge([local, clone, other])
    expect(plan.documents.get('other')?.organizations.map((sent) => sent.spent)).toEqual([
      { [CYCLE]: { [LOCAL_ID]: 12.5 } }
    ])
    expect(plan.problems.get('clone')).toEqual([{ kind: 'shared-host-id', withHosts: ['local'] }])
    expect(plan.problems.has('local')).toBe(false)
  })

  it('sends a host nothing for an organization it does not have', () => {
    const workOnly = host('work-only', false, OTHER_ID, [organization('work', WORK, entry(WORK))])
    expect(planGrazrPoolMerge([local, workOnly]).documents.has('work-only')).toBe(false)
  })
})
