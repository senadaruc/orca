import type { GrazrPoolMergeEntry } from '../../shared/grazr-status-report'

export type GrazrPoolMergeDocument = {
  grazr_org_merge: 1
  organizations: GrazrPoolMergeEntry[]
}

/** The `org merge --stdin` document: every host's `merge` entries, unchanged and in host order.
 *  The engine does the arithmetic, so nothing here reads a figure. Null when there is none. */
export function buildGrazrPoolMergeDocument(
  pools: readonly ({ organizations: readonly { merge: GrazrPoolMergeEntry | null }[] } | null)[]
): GrazrPoolMergeDocument | null {
  const organizations = pools.flatMap((pool) =>
    (pool?.organizations ?? []).flatMap((organization) =>
      organization.merge === null ? [] : [organization.merge]
    )
  )
  return organizations.length === 0 ? null : { grazr_org_merge: 1, organizations }
}
