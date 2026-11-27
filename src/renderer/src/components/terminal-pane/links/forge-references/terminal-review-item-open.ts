import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { getTaskPageRepoSourceContext } from '@/lib/task-repo-source-context'
import { lookupGitLabWorkItemByPathForSource } from '@/lib/gitlab-work-item-source-lookup'
import { lookupGitHubWorkItemByOwnerRepoForSource } from '@/lib/work-items/github/github-work-item-source-lookup'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-item-types'
import type { Repo } from '../../../../../../shared/repo-types'
import { createTerminalForgeWorkspaceResolver } from './terminal-forge-reference-workspace'
import {
  resolveTerminalReviewItemLink,
  type TerminalReviewItemLink,
  type TerminalReviewItemResolver
} from './terminal-review-item-link'

// Why: preflight describes the focused workspace's owner host; only then can it vouch for this repo.
function lacksProviderAuth(
  state: AppState,
  worktreeId: string,
  provider: TerminalReviewItemLink['provider']
): boolean {
  if (state.activeWorktreeId !== worktreeId || !state.preflightStatusChecked) {
    return false
  }
  const tool = provider === 'github' ? state.preflightStatus?.gh : state.preflightStatus?.glab
  return Boolean(tool && (!tool.installed || !tool.authenticated))
}

// GitLab's item view reloads from the repo's issue source; 'origin' skips an upstream remote.
function gitLabItemViewResolvesRemote(repo: Repo): boolean {
  return repo.issueSourcePreference !== 'origin' || repo.gitRemoteIdentity?.remoteName === 'origin'
}

async function lookupGitHubItem(
  link: Extract<TerminalReviewItemLink, { provider: 'github' }>,
  repo: Repo,
  type: 'issue' | 'pr'
): Promise<GitHubWorkItem | null> {
  return lookupGitHubWorkItemByOwnerRepoForSource({
    repoPath: repo.path,
    repoId: repo.id,
    sourceContext: getTaskPageRepoSourceContext(repo, 'github'),
    owner: link.owner,
    repo: link.repo,
    host: link.host,
    number: link.number,
    type
  }).catch(() => null)
}

async function openReviewItemInOrca(link: TerminalReviewItemLink, repo: Repo): Promise<boolean> {
  const repoHostId = getRepoExecutionHostId(repo)
  if (link.provider === 'gitlab') {
    const item = await lookupGitLabWorkItemByPathForSource({
      repoPath: repo.path,
      repoId: repo.id,
      sourceContext: getTaskPageRepoSourceContext(repo, 'gitlab'),
      host: link.host,
      path: link.path,
      iid: link.number,
      type: link.type
    }).catch(() => null)
    if (!item) {
      return false
    }
    useAppStore.getState().openTaskPage(
      {
        taskSource: 'gitlab',
        preselectedRepoId: repo.id,
        openGitLabWorkItem: { ...item, repoHostId },
        openGitLabSourceContext: getTaskPageRepoSourceContext(repo, 'gitlab', item.projectRef)
      },
      { recordTasksInteraction: false }
    )
    return true
  }
  // `#123` on GitHub names an issue URL that may be a pull request.
  const item =
    (await lookupGitHubItem(link, repo, link.type)) ??
    (link.type === 'issue' ? await lookupGitHubItem(link, repo, 'pr') : null)
  if (!item) {
    return false
  }
  useAppStore.getState().openTaskPage(
    {
      taskSource: 'github',
      preselectedRepoId: repo.id,
      openGitHubWorkItem: { ...item, repoHostId },
      openGitHubSourceContext: getTaskPageRepoSourceContext(repo, 'github')
    },
    { recordTasksInteraction: false }
  )
  return true
}

/** Per-terminal resolver for links Orca can open in its own merge request, pull request or issue
 *  view; folders, floating terminals, other projects and hosts without forge sign-in get none. */
export function createTerminalReviewItemResolver(worktreeId: string): TerminalReviewItemResolver {
  const resolveWorkspace = createTerminalForgeWorkspaceResolver(worktreeId)
  return (url) => {
    const workspace = resolveWorkspace()
    const link = workspace ? resolveTerminalReviewItemLink(url, workspace.target) : null
    if (
      !workspace ||
      !link ||
      (link.provider === 'gitlab' && !gitLabItemViewResolvesRemote(workspace.repo)) ||
      lacksProviderAuth(useAppStore.getState(), worktreeId, link.provider)
    ) {
      return null
    }
    return () => openReviewItemInOrca(link, workspace.repo)
  }
}
