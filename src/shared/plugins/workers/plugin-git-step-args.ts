/** The limits, names and argument shapes plugin git steps are checked against. */

export const PLUGIN_GIT_MAX_STEPS = 16
export const PLUGIN_GIT_MAX_ARGS = 64
export const PLUGIN_GIT_MAX_ARG_CHARS = 4096
export const PLUGIN_GIT_MAX_STDIN_CHARS = 256 * 1024

export const PLUGIN_GIT_SUBCOMMANDS = [
  'rev-parse',
  'status',
  'config',
  'remote',
  'read-tree',
  'add',
  'write-tree',
  'commit-tree',
  'diff',
  'diff-tree',
  'ls-tree',
  'cat-file',
  'rev-list',
  'log',
  'merge-base',
  'ls-remote',
  'fetch',
  'push',
  'update-ref',
  'restore',
  'worktree'
] as const

export type PluginGitSubcommand = (typeof PLUGIN_GIT_SUBCOMMANDS)[number]

export type PluginGitStepVerdict =
  /** `remote`: the remote name a network step reaches, which must be configured to run. */
  { ok: true; subcommand: PluginGitSubcommand; remote?: string } | { ok: false; reason: string }

/** One step's outcome; `exitCode` null when git was stopped (timeout, or output past the cap). */
export type PluginGitStepOutcome = {
  subcommand: string
  exitCode: number | null
  stdout: string
  stderr: string
  /** Output was cut to fit the answer, or git was stopped for writing too much. */
  truncated: boolean
  timedOut: boolean
}

/** A batch's outcome: it stops at the first step that fails. */
export type PluginGitStepBatchOutcome = {
  steps: PluginGitStepOutcome[]
  /** Every step ran and exited 0. */
  completed: boolean
}

/** A remote as `git remote add` names it; never a URL or a path. */
export const PLUGIN_GIT_REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
/** The only refs a plugin may push: handover refs and branches, one plain name deep. */
export const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
// `ext::`, `fd::` and any other transport helper address.
export const TRANSPORT_HELPER = /^[A-Za-z][A-Za-z0-9+.-]*::/
const REF_NAME = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}'
/** The one local namespace a plugin's steps may write or delete: `refs/handover/<name>`. The
 *  prefix matches exactly in lower case, so `refs/Heads/...` never aliases a branch on a
 *  case-insensitive disk. */
const PRIVATE_REF = new RegExp(`^refs/handover/${REF_NAME}$`)
/** Handover refs a remote holds: the ref, or the branch fallback for hosts that refuse it. */
const HANDOVER_REF = new RegExp(`^refs/(?:heads/)?handover/${REF_NAME}$`)

function isPlainRefName(ref: string): boolean {
  return !ref.includes('..') && !ref.includes('@{') && !ref.endsWith('.lock')
}

export const isPluginPrivateRef = (ref: string) => PRIVATE_REF.test(ref) && isPlainRefName(ref)
export const isPluginHandoverRef = (ref: string) => HANDOVER_REF.test(ref) && isPlainRefName(ref)

const SUBCOMMANDS: ReadonlySet<string> = new Set(PLUGIN_GIT_SUBCOMMANDS)

export function isSubcommand(value: string): value is PluginGitSubcommand {
  return SUBCOMMANDS.has(value)
}

export function optionName(arg: string): string {
  const equals = arg.indexOf('=')
  return equals === -1 ? arg : arg.slice(0, equals)
}

/** Options before `--`, and what follows it. */
export function splitAtDashDash(rest: readonly string[]): {
  before: string[]
  after: string[] | null
} {
  const index = rest.indexOf('--')
  return index === -1
    ? { before: [...rest], after: null }
    : { before: rest.slice(0, index), after: rest.slice(index + 1) }
}

export function onlyOptions(
  args: readonly string[],
  allowed: ReadonlySet<string>,
  subcommand: string
): string | null {
  const unknown = args.find((arg) => arg.startsWith('-') && !allowed.has(optionName(arg)))
  return unknown ? `${subcommand} does not take ${optionName(unknown)}` : null
}

export const positional = (args: readonly string[]) => args.filter((arg) => !arg.startsWith('-'))
