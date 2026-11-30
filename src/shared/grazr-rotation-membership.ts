// Which enrolled accounts a host rotates through: its ACCOUNTS list, every account when that is empty.
// An enrolled account left out of a non-empty list is disabled: its login stays, grazr never moves to it.

type Membership = {
  order: readonly string[]
  accounts: readonly { id: string; name: string }[]
}

export function isGrazrAccountDisabled(report: Pick<Membership, 'order'>, name: string): boolean {
  return report.order.length > 0 && !report.order.includes(name)
}

export function grazrDisabledAccountIds(report: Membership): Set<string> {
  return new Set(
    report.accounts.filter((a) => isGrazrAccountDisabled(report, a.name)).map((a) => a.id)
  )
}

// `set ACCOUNTS` takes enrolled names only, so a listed name with no record drops out on a write.
function rotationNames(report: Membership): string[] {
  const enrolled = report.accounts.map((a) => a.name)
  return report.order.length === 0 ? enrolled : report.order.filter((n) => enrolled.includes(n))
}

/** ACCOUNTS without `name`; null when no account would be left, since an empty ACCOUNTS means every one. */
export function grazrOrderWithout(report: Membership, name: string): string[] | null {
  const rest = rotationNames(report).filter((n) => n !== name)
  return rest.length === 0 ? null : rest
}

/** ACCOUNTS with `name` back at its end. */
export function grazrOrderWith(report: Membership, name: string): string[] {
  return [...rotationNames(report).filter((n) => n !== name), name]
}
