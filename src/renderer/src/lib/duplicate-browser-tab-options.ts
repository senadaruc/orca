import type { BrowserTab } from '../../../shared/browser-workspace-types'

export function buildDuplicatedBrowserTabOptions(
  source: Pick<
    BrowserTab,
    'title' | 'sessionProfileId' | 'sessionPartition' | 'browsesFromThisDevice'
  >
): {
  title: string
  sessionProfileId: string | null
  sessionPartition: string | null
  browsesFromThisDevice?: boolean
} {
  return {
    title: source.title,
    sessionProfileId: source.sessionProfileId ?? null,
    sessionPartition: source.sessionPartition ?? null,
    ...(source.browsesFromThisDevice ? { browsesFromThisDevice: true } : {})
  }
}
