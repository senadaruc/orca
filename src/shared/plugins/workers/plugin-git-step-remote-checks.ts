import {
  COMMIT_ID,
  onlyOptions,
  PLUGIN_GIT_REMOTE_NAME,
  positional,
  isPluginHandoverRef,
  isPluginPrivateRef,
  splitAtDashDash
} from './plugin-git-step-args'

/** Plugin git steps that read config and remotes or reach one: what each may name. */

/** The config a handover reads: where remotes and branches point, and who commits. Never a
 *  credential, header or URL rewrite, which `http.*`, `credential.*` and `url.*` can hold. */
export const READABLE_CONFIG_KEY =
  /^(?:remote\.[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(?:url|pushurl)|branch\.[A-Za-z0-9][A-Za-z0-9._/-]{0,199}\.(?:remote|merge)|core\.bare|user\.(?:name|email))$/

export function checkConfig(rest: readonly string[]): string | null {
  const [mode, ...more] = rest
  if (mode !== '--get') {
    return 'config reads one key, with --get'
  }
  if (more.some((arg) => arg.startsWith('-') && arg !== '-z' && arg !== '--null')) {
    return 'config takes no option besides -z'
  }
  const keys = positional(more)
  return keys.length === 1 && READABLE_CONFIG_KEY.test(keys[0])
    ? null
    : 'config reads only remote.<name>.url/pushurl, branch.<name>.remote/merge, core.bare and user.name/email'
}

/** Whether git reads this remote URL key: its value is returned only with credentials removed. */
export function isPluginGitUrlConfigKey(key: string): boolean {
  return /^remote\..+\.(?:url|pushurl)$/.test(key)
}

export function checkRemote(rest: readonly string[]): string | null {
  if (rest.length === 0 || (rest.length === 1 && (rest[0] === '-v' || rest[0] === '--verbose'))) {
    return null
  }
  const [action, ...more] = rest
  if (action !== 'get-url') {
    return 'remote only lists remotes or reads one with get-url'
  }
  const names = positional(more)
  if (more.some((arg) => arg.startsWith('-') && arg !== '--push' && arg !== '--all')) {
    return 'remote get-url takes only --push and --all'
  }
  return names.length === 1 && PLUGIN_GIT_REMOTE_NAME.test(names[0])
    ? null
    : 'remote get-url takes one remote name'
}

/** `[--]` remote, then refspecs; the remote must be a configured name, never a URL or path. */
export function remoteAndRefspecs(
  rest: readonly string[],
  allowed: ReadonlySet<string>,
  subcommand: string
): { remote: string; refspecs: string[] } | string {
  const { before, after } = splitAtDashDash(rest)
  const optionIssue = onlyOptions(before, allowed, subcommand)
  if (optionIssue) {
    return optionIssue
  }
  const operands = [...positional(before), ...(after ?? [])]
  const [remote, ...refspecs] = operands
  if (!remote || !PLUGIN_GIT_REMOTE_NAME.test(remote)) {
    return `${subcommand} needs a remote name, not a URL or path`
  }
  return { remote, refspecs }
}

export const FETCH_OPTIONS = new Set([
  '--no-tags',
  '--no-recurse-submodules',
  '--no-write-fetch-head',
  '--quiet',
  '-q'
])

export function checkFetch(rest: readonly string[]): string | null {
  const parsed = remoteAndRefspecs(rest, FETCH_OPTIONS, 'fetch')
  if (typeof parsed === 'string') {
    return parsed
  }
  for (const refspec of parsed.refspecs) {
    const spec = refspec.startsWith('+') ? refspec.slice(1) : refspec
    const [source, destination, extra] = spec.split(':')
    if (
      extra !== undefined ||
      !source ||
      !(COMMIT_ID.test(source) || isPluginHandoverRef(source))
    ) {
      return 'fetch reads only a commit id, refs/handover/<name> or refs/heads/handover/<name>'
    }
    if (destination !== undefined && !isPluginPrivateRef(destination)) {
      return 'fetch may write only refs/handover/<name>'
    }
  }
  return null
}

export const PUSH_OPTIONS = new Set(['--porcelain', '--quiet', '-q', '--atomic'])

export function checkPush(rest: readonly string[]): string | null {
  const parsed = remoteAndRefspecs(rest, PUSH_OPTIONS, 'push')
  if (typeof parsed === 'string') {
    return parsed
  }
  if (parsed.refspecs.length === 0) {
    return 'push needs an explicit refspec'
  }
  // Deleting is one handover ref alone: `:<ref>`, never beside a commit refspec.
  if (parsed.refspecs.some((refspec) => refspec.startsWith(':'))) {
    const [deleted, ...more] = parsed.refspecs
    return more.length === 0 && isPluginHandoverRef(deleted.slice(1))
      ? null
      : 'push deletes one refs/handover/<name> or refs/heads/handover/<name> alone, as :<ref>'
  }
  for (const refspec of parsed.refspecs) {
    const [source, destination, extra] = refspec.split(':')
    if (extra !== undefined || !source || !COMMIT_ID.test(source)) {
      return 'push sends a commit id to a handover ref, never forced'
    }
    if (!destination || !isPluginHandoverRef(destination)) {
      return 'push may create only refs/handover/<name> or refs/heads/handover/<name>'
    }
  }
  return null
}

export const LS_REMOTE_OPTIONS = new Set([
  '--heads',
  '--tags',
  '--refs',
  '--quiet',
  '-q',
  '-h',
  '-t',
  '--exit-code',
  '--symref'
])

export function checkLsRemote(rest: readonly string[]): string | null {
  const parsed = remoteAndRefspecs(rest, LS_REMOTE_OPTIONS, 'ls-remote')
  return typeof parsed === 'string' ? parsed : null
}

export function checkUpdateRef(rest: readonly string[]): string | null {
  const [flag, ref, oldValue, extra] = rest
  if (flag !== '-d' || !ref || extra !== undefined) {
    return 'update-ref only deletes one ref, with -d'
  }
  if (!isPluginPrivateRef(ref)) {
    return 'update-ref may delete only refs/handover/<name>'
  }
  return oldValue === undefined || COMMIT_ID.test(oldValue)
    ? null
    : 'update-ref -d takes a full commit id as the old value'
}
