import type { Repo } from '../../../../../../shared/repo-types'
import type { ParsedTerminalForgeReference } from '../../../../../../shared/terminal/links/terminal-forge-reference-extraction'
import { getGitRemoteProviderIdentity } from '../../../../../../shared/project-host-setup-projection'
import { parseRemoteRepo } from '../../../right-sidebar/source-control/review/remote-repo'

export type TerminalForgeReferenceTarget = {
  provider: 'github' | 'gitlab'
  /** Project web URL without credentials, e.g. `https://gitlab.com/group/sub/project`. */
  webBaseUrl: string
}

// Mirrors the GitHub Enterprise host rule in project-host-setup-projection.
function isGitLabNamedHost(hostname: string): boolean {
  return hostname.startsWith('gitlab.') || hostname.startsWith('gitlab-')
}

/** The forge a repo's primary remote points at; `isKnownGitLabOrigin` vouches for self-hosted GitLab hosts. */
export function resolveTerminalForgeReferenceTarget(
  repo: Pick<Repo, 'gitRemoteIdentity'>,
  isKnownGitLabOrigin: (origin: string) => boolean = () => false
): TerminalForgeReferenceTarget | null {
  const remoteUrl = repo.gitRemoteIdentity?.remoteUrl
  const remote = remoteUrl ? parseRemoteRepo(remoteUrl) : null
  if (!remote) {
    return null
  }
  let web: URL
  try {
    web = new URL(remote.webBaseUrl)
  } catch {
    return null
  }
  // Why: a malformed scp-style remote can carry userinfo into the web URL; never link it.
  if (web.username || web.password || web.pathname.includes('@')) {
    return null
  }
  const provider =
    remote.provider === 'github' || remote.provider === 'gitlab'
      ? remote.provider
      : remote.provider !== null
        ? null
        : getGitRemoteProviderIdentity(repo)
          ? 'github'
          : isGitLabNamedHost(web.hostname) || isKnownGitLabOrigin(web.origin)
            ? 'gitlab'
            : null
  return provider ? { provider, webBaseUrl: remote.webBaseUrl } : null
}

/** GitLab: `!` merge requests, `#` issues. GitHub: `#` only; its issue URL redirects to a pull request. */
export function buildTerminalForgeReferenceUrl(
  target: TerminalForgeReferenceTarget,
  reference: Pick<ParsedTerminalForgeReference, 'sigil' | 'number'>
): string | null {
  if (target.provider === 'gitlab') {
    const kind = reference.sigil === '!' ? 'merge_requests' : 'issues'
    return `${target.webBaseUrl}/-/${kind}/${reference.number}`
  }
  return reference.sigil === '#' ? `${target.webBaseUrl}/issues/${reference.number}` : null
}
