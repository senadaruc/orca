import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { parseGitHubIssueOrPRLink } from '../../../../../../shared/github/links'
import { parseGitLabIssueOrMRLink } from '../../../../../../shared/new-workspace/gitlab-links'
import type { TerminalForgeReferenceTarget } from './terminal-forge-reference-target'

export type TerminalReviewItemLink =
  | { provider: 'gitlab'; host: string; path: string; number: number; type: 'issue' | 'mr' }
  | {
      provider: 'github'
      host: string
      owner: string
      repo: string
      number: number
      type: 'issue' | 'pr'
    }

/** Opens the linked item in Orca's own view; resolves false when it could not. */
export type TerminalReviewItemOpener = () => Promise<boolean>

/** Null when the URL is not a review item Orca can show for this terminal's workspace. */
export type TerminalReviewItemResolver = (url: string) => TerminalReviewItemOpener | null

function sameProject(target: TerminalForgeReferenceTarget, host: string, path: string): boolean {
  let web: URL
  try {
    web = new URL(target.webBaseUrl)
  } catch {
    return false
  }
  // GitHub and GitLab route project paths case-insensitively.
  return (
    web.host.toLowerCase() === host.toLowerCase() &&
    web.pathname.replace(/^\/+|\/+$/g, '').toLowerCase() === path.toLowerCase()
  )
}

/** The merge request, pull request or issue a URL names, when it belongs to the workspace's
 *  forge project; Orca's item views resolve that project, so any other project is refused. */
export function resolveTerminalReviewItemLink(
  url: string,
  target: TerminalForgeReferenceTarget | null
): TerminalReviewItemLink | null {
  if (target?.provider === 'gitlab') {
    const link = parseGitLabIssueOrMRLink(url)
    return link && sameProject(target, link.slug.host, link.slug.path)
      ? { provider: 'gitlab', ...link.slug, number: link.number, type: link.type }
      : null
  }
  if (target?.provider === 'github') {
    const link = parseGitHubIssueOrPRLink(url)
    const host = link?.slug.host
    return link && host && sameProject(target, host, `${link.slug.owner}/${link.slug.repo}`)
      ? {
          provider: 'github',
          host,
          owner: link.slug.owner,
          repo: link.slug.repo,
          number: link.number,
          type: link.type
        }
      : null
  }
  return null
}

/** Never leaves a click without a result: a failed in-Orca open falls back to the browser. */
export function openTerminalReviewItemOrFallback(
  openInOrca: () => Promise<boolean>,
  openInBrowser: () => void
): Promise<void> {
  return openInOrca()
    .catch(() => false)
    .then((opened) => {
      if (opened) {
        return
      }
      toast.error(
        translate(
          'auto.components.terminal.pane.TerminalLinkActionPopover.openInOrcaFailed',
          'Could not open this in Orca. Opened it in the browser instead.'
        )
      )
      openInBrowser()
    })
}
