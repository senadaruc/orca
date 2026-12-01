import { translate } from '@/i18n/i18n'
import type { AppState } from '../../types'
import type { NewBrowserTabProfile } from './browser-slice-contract'
import { findWorktreeById } from '../worktree-helpers'
import { getBrowserWorktreeHostId, getDefaultBrowserProfileForHost } from './browser-host-state'
import { selectFolderWorkspaces, selectWorktreesByRepo } from '../../workspace-record-selectors'
import { parseWorkspaceKey } from '../../../../../shared/workspace-scope'
import { isPublicWebUrl } from '../../../../../shared/browser-public-url'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host'
import {
  getManagedBrowserProfileOwner,
  type ManagedBrowserProfileOwner
} from '../../../../../shared/browser-profile-scope'

/** Profile a new tab gets when its caller names none: the workspace's own under a repo or workspace scope, else the host default. */
export function resolveNewBrowserTabProfile(
  state: AppState,
  worktreeId: string,
  hostId: ExecutionHostId
): NewBrowserTabProfile {
  const owner = managedProfileOwner(state, worktreeId, hostId)
  if (owner) {
    return state.ensureManagedBrowserSessionProfile(
      owner,
      managedProfileLabel(state, owner, worktreeId)
    )
  }
  return {
    sessionProfileId:
      runtimePickForDesktopPage(state, worktreeId, hostId) ??
      resolveHostDefaultBrowserProfile(state, hostId)
  }
}

/** Whether a new page for `url` skips its workspace's SSH tunnel and browses from this device on
 *  the profile picked for the workspace's runtime, so it has that profile's own cookies. Only a
 *  public URL qualifies: it reaches the same site from here, while private ones need the host. */
export function browsesFromThisDevice(
  state: AppState,
  worktreeId: string,
  hostId: ExecutionHostId,
  url: string
): boolean {
  return (
    isPublicWebUrl(url) &&
    !managedProfileOwner(state, worktreeId, hostId) &&
    runtimePickForDesktopPage(state, worktreeId, hostId) !== null
  )
}

function managedProfileOwner(
  state: AppState,
  worktreeId: string,
  hostId: ExecutionHostId
): ManagedBrowserProfileOwner | null {
  const hostKind = parseExecutionHostId(hostId)?.kind
  // Why local and SSH only: those pages render on this desktop's profiles; a paired host's pages use its own.
  return hostKind === 'local' || hostKind === 'ssh'
    ? getManagedBrowserProfileOwner(state.settings?.browserProfileScope, worktreeId)
    : null
}

function isDesktopProfile(state: AppState, profileId: string | null): profileId is string {
  return (
    profileId !== null &&
    state.browserSessionProfilesByHostId[LOCAL_EXECUTION_HOST_ID]?.some(
      (profile) => profile.id === profileId
    ) === true
  )
}

/** For a page this desktop renders in a runtime workspace: the runtime's pick when it names one
 *  of this desktop's profiles (`orca tab profile default --for-host`); a stale pick is ignored. */
function runtimePickForDesktopPage(
  state: AppState,
  worktreeId: string,
  hostId: ExecutionHostId
): string | null {
  if (parseExecutionHostId(hostId)?.kind === 'runtime') {
    return null
  }
  const workspaceHostId = getBrowserWorktreeHostId(state, worktreeId)
  if (parseExecutionHostId(workspaceHostId)?.kind !== 'runtime') {
    return null
  }
  const pick = getDefaultBrowserProfileForHost(state, workspaceHostId)
  return isDesktopProfile(state, pick) ? pick : null
}

/** The default of the host that renders the page; a paired runtime renders with its own profiles. */
function resolveHostDefaultBrowserProfile(state: AppState, hostId: ExecutionHostId): string | null {
  const profileId = getDefaultBrowserProfileForHost(state, hostId)
  if (parseExecutionHostId(hostId)?.kind !== 'runtime') {
    return profileId
  }
  const runtimeProfiles = state.browserSessionProfilesByHostId[hostId]
  // Why: a pick of this desktop's profile is never the runtime's own; its cached list can lag a pick it confirmed.
  const runtimeHasProfile =
    runtimeProfiles?.some((profile) => profile.id === profileId) === true ||
    !isDesktopProfile(state, profileId)
  return runtimeHasProfile ? profileId : null
}

function managedProfileLabel(
  state: AppState,
  owner: ManagedBrowserProfileOwner,
  worktreeId: string
): string {
  if (owner.kind === 'repo') {
    const name = state.repos.find((repo) => repo.id === owner.id)?.displayName ?? owner.id
    return translate('settings.browser.profileScope.repoProfileLabel', 'Repo: {{name}}', { name })
  }
  const scope = parseWorkspaceKey(worktreeId)
  const name =
    (scope?.type === 'folder'
      ? selectFolderWorkspaces(state).find((folder) => folder.id === scope.folderWorkspaceId)?.name
      : findWorktreeById(selectWorktreesByRepo(state), worktreeId)?.displayName) || worktreeId
  return translate('settings.browser.profileScope.worktreeProfileLabel', 'Workspace: {{name}}', {
    name
  })
}
