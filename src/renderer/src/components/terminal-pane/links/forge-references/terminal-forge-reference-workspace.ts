import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { getRepoMapFromState, getWorktreeMapFromState } from '@/store/selectors'
import type { Repo } from '../../../../../../shared/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import {
  resolveTerminalForgeReferenceTarget,
  type TerminalForgeReferenceTarget
} from './terminal-forge-reference-target'

export type TerminalForgeWorkspace = { repo: Repo; target: TerminalForgeReferenceTarget }

function hasGitLabReviewOnOrigin(reviews: AppState['hostedReviewCache'], origin: string): boolean {
  const prefix = `${origin}/`
  return Object.values(reviews).some(
    (entry) => entry.data?.provider === 'gitlab' && entry.data.url.startsWith(prefix)
  )
}

/** Per-workspace repo and forge from store state the renderer already holds; folders, floating
 *  terminals and repos without a probed remote resolve to null. Memoized on store identities. */
export function createTerminalForgeWorkspaceResolver(
  worktreeId: string
): () => TerminalForgeWorkspace | null {
  let memo: {
    worktree: Worktree
    repo: Repo
    reviews: AppState['hostedReviewCache']
    workspace: TerminalForgeWorkspace | null
  } | null = null
  return () => {
    const state = useAppStore.getState()
    const worktree = getWorktreeMapFromState(state).get(worktreeId)
    const repo = worktree ? getRepoMapFromState(state).get(worktree.repoId) : undefined
    if (!worktree || !repo || repo.kind === 'folder') {
      return null
    }
    const reviews = state.hostedReviewCache
    if (memo?.worktree === worktree && memo.repo === repo && memo.reviews === reviews) {
      return memo.workspace
    }
    // A linked merge request or GitLab review proves a self-hosted host is GitLab.
    const target = resolveTerminalForgeReferenceTarget(
      repo,
      (origin) =>
        worktree.linkedGitLabMR != null ||
        worktree.linkedGitLabIssue != null ||
        hasGitLabReviewOnOrigin(reviews, origin)
    )
    memo = { worktree, repo, reviews, workspace: target ? { repo, target } : null }
    return memo.workspace
  }
}

export function createTerminalForgeReferenceTargetResolver(
  worktreeId: string
): () => TerminalForgeReferenceTarget | null {
  const resolveWorkspace = createTerminalForgeWorkspaceResolver(worktreeId)
  return () => resolveWorkspace()?.target ?? null
}
