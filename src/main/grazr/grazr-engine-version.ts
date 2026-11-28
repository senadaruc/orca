import type { GrazrHostOutcome } from '../../shared/grazr-api-types'

// Why: the bundled version cannot change while the app runs, so one read serves every status.
export function cachedBundledVersion(read: () => Promise<string>): () => Promise<string> {
  let version: Promise<string> | null = null
  return () => {
    version ??= read()
    return version
  }
}

type EngineVersion = { base: number[]; fork: number }

// "0.4.7+fork.19"; an upstream "0.4.7" is fork 0, so any fork build of that base is newer.
function parseEngineVersion(text: string): EngineVersion | null {
  const match = /^(\d+(?:\.\d+)*)(?:\+fork\.(\d+))?$/.exec(text.trim())
  if (!match) {
    return null
  }
  return {
    base: match[1].split('.').map(Number),
    fork: match[2] === undefined ? 0 : Number(match[2])
  }
}

function compareEngineVersions(a: EngineVersion, b: EngineVersion): number {
  for (let index = 0; index < Math.max(a.base.length, b.base.length); index += 1) {
    const difference = (a.base[index] ?? 0) - (b.base[index] ?? 0)
    if (difference !== 0) {
      return difference
    }
  }
  return a.fork - b.fork
}

/** Whether the installed engine is older than the bundled one. A newer one is never offered a
 *  downgrade; a version either side cannot read counts as outdated only when the two differ. */
export function isEngineVersionOlder(installed: string, bundled: string): boolean {
  const parsedInstalled = parseEngineVersion(installed)
  const parsedBundled = parseEngineVersion(bundled)
  if (parsedInstalled === null || parsedBundled === null) {
    return installed.trim() !== bundled.trim()
  }
  return compareEngineVersions(parsedInstalled, parsedBundled) < 0
}

const FIRST_POOL_ENGINE: EngineVersion = { base: [0, 4, 7], fork: 19 }

const FIRST_API_MODE_ENGINE: EngineVersion = { base: [0, 4, 7], fork: 23 }

function isAtLeast(version: string | null, first: EngineVersion): boolean {
  const parsed = version === null ? null : parseEngineVersion(version)
  return parsed !== null && compareEngineVersions(parsed, first) >= 0
}

/** The credit pool (`pool` in status, the `org` verbs) arrived in 0.4.7+fork.19. */
export const supportsPool = (version: string | null): boolean =>
  isAtLeast(version, FIRST_POOL_ENGINE)

/** API mode (`api-mode`, `org use`, `org next`, `org set LABEL attested`) arrived in 0.4.7+fork.23. */
export const supportsApiMode = (version: string | null): boolean =>
  isAtLeast(version, FIRST_API_MODE_ENGINE)

// Why: only a reachable host with a reported version can be known to be behind the bundled engine.
export function isEngineOutdated(
  outcome: GrazrHostOutcome,
  bundledVersion: string | null
): boolean {
  if (outcome.kind !== 'ok' || bundledVersion === null) {
    return false
  }
  const installed = outcome.report.version?.trim() ?? ''
  return installed !== '' && isEngineVersionOlder(installed, bundledVersion)
}
