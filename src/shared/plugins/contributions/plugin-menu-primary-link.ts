import { parseGitHubIssueOrPRLink } from '../../github/links'
import { parseGitLabIssueOrMRLink } from '../../new-workspace/gitlab-links'
import type { PluginMenuPrimary } from './plugin-menu-contribution'

/** Whether a `terminal/link` item's `primary` takes this link's direct click; any host, since the
 *  plugin decides which hosts it knows. Issue links stay with Orca. */
export function pluginMenuPrimaryClaimsLink(primary: PluginMenuPrimary, url: string): boolean {
  return (
    primary === 'reviewLink' &&
    (parseGitLabIssueOrMRLink(url)?.type === 'mr' || parseGitHubIssueOrPRLink(url)?.type === 'pr')
  )
}
