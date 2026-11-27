import { describe, expect, it } from 'vitest'
import { buildGrazrPoolMergeDocument } from './grazr-pool-ledger-merge'

const HOME_ON_A = {
  organization_id: 'org-home-1',
  fingerprint: '8c06b9f0',
  spent: { '2026-11-14': { hosta: 12.5 } },
  unknown_runs_by_host: { '2026-11-14': { hosta: 1 } },
  adjust_usd: 0,
  reconciled_at: null,
  future_field: { kept: true }
}
const WORK_ON_A = { organization_id: null, fingerprint: '2b822d5a', spent: {}, adjust_usd: -57.9 }
const HOME_ON_B = {
  organization_id: 'org-home-1',
  fingerprint: '8c06b9f0',
  spent: { '2026-11-14': { hostb: 3 } }
}

const pool = (merges: (Record<string, unknown> | null)[]) => ({
  organizations: merges.map((merge) => ({ merge }))
})

describe('buildGrazrPoolMergeDocument', () => {
  it("concatenates every host's merge entries unchanged, in host order", () => {
    expect(
      buildGrazrPoolMergeDocument([pool([HOME_ON_A, WORK_ON_A]), null, pool([null, HOME_ON_B])])
    ).toEqual({
      grazr_org_merge: 1,
      organizations: [HOME_ON_A, WORK_ON_A, HOME_ON_B]
    })
  })

  it('has no document when no host has an entry', () => {
    expect(buildGrazrPoolMergeDocument([null, pool([null])])).toBeNull()
  })
})
