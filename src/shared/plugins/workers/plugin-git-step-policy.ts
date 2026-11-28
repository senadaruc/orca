/**
 * Which git commands a plugin may run in a workspace (`workspace.runGitSteps`). Each step is an
 * argv array whose first entry is the subcommand, so no global option, alias or shell can come
 * before it. The allowlist covers capturing a working tree as a commit in a temporary index,
 * pushing and fetching handover refs, and laying a commit over a fresh worktree; nothing else.
 */

import {
  isSubcommand,
  onlyOptions,
  optionName,
  PLUGIN_GIT_MAX_ARGS,
  PLUGIN_GIT_MAX_ARG_CHARS,
  positional,
  splitAtDashDash,
  TRANSPORT_HELPER,
  type PluginGitStepVerdict,
  type PluginGitSubcommand
} from './plugin-git-step-args'
import {
  checkConfig,
  checkFetch,
  checkLsRemote,
  checkPush,
  checkRemote,
  checkUpdateRef,
  FETCH_OPTIONS,
  LS_REMOTE_OPTIONS,
  PUSH_OPTIONS,
  remoteAndRefspecs
} from './plugin-git-step-remote-checks'
import { isPluginGitNetworkStep } from './plugin-git-step-argv'

/** Options that run a program, write or read a file the plugin names, or change config. */
const REFUSED_LONG_OPTIONS = new Set([
  '--exec',
  '--upload-pack',
  '--receive-pack',
  '--output',
  '--config',
  '--config-env',
  '--template',
  '--ext-diff',
  '--textconv',
  '--filters',
  '--no-index',
  '--pathspec-from-file',
  '--open-files-in-pager',
  '--gpg-sign',
  '--sign',
  '--signed',
  '--show-signature',
  '--recurse-submodules',
  '--push-option',
  '--server-option'
])
/** Short options with the same reach: `-c` config, `-u` upload-pack, `-o` output/push option,
 *  `-O` order or pager file, `-S` signing, `-F` message file. */
const REFUSED_SHORT_OPTIONS = new Set(['c', 'u', 'o', 'O', 'S', 'F'])

const refuse = (reason: string): PluginGitStepVerdict => ({ ok: false, reason })

/** A refused option, or an abbreviation git would expand to one (`--upload-p`, `--out`). */
function isRefusedLongOption(name: string): boolean {
  return (
    REFUSED_LONG_OPTIONS.has(name) ||
    (name.length >= 4 && [...REFUSED_LONG_OPTIONS].some((refused) => refused.startsWith(name)))
  )
}

/**
 * Why an argument is refused wherever it appears, or null. Pathspecs after `--` are not options;
 * an option the subcommand allows by its exact name is never read as an abbreviation.
 */
function globalRefusal(
  arg: string,
  isOption: boolean,
  exactOptions: ReadonlySet<string>
): string | null {
  if (arg.includes('\0')) {
    return 'an argument holds a NUL byte'
  }
  if (arg.length > PLUGIN_GIT_MAX_ARG_CHARS) {
    return `an argument is over ${PLUGIN_GIT_MAX_ARG_CHARS} characters`
  }
  if (TRANSPORT_HELPER.test(arg)) {
    return `${arg.slice(0, 32)} names a transport helper`
  }
  if (!isOption) {
    return null
  }
  const name = optionName(arg)
  if (arg.startsWith('--')) {
    return !exactOptions.has(name) && isRefusedLongOption(name) ? `${name} is not allowed` : null
  }
  if (/^-[A-Za-z]+/.test(arg)) {
    const flag = arg.slice(1).match(/^[A-Za-z]+/)?.[0] ?? ''
    const refused = [...flag].find((letter) => REFUSED_SHORT_OPTIONS.has(letter))
    return refused ? `-${refused} is not allowed` : null
  }
  return null
}

/** A revision as a read takes it: no path separator first, no `..`, no shell or space. */
const REVISION_LIKE = /^[A-Za-z0-9_@][A-Za-z0-9._/@{}^~:+-]*$/
/** A revision `diff` compares, so it never falls into `--no-index` on two paths. */
const DIFF_REVISION =
  /^(?:[0-9a-f]{4,64}|HEAD|ORIG_HEAD|FETCH_HEAD|refs\/[A-Za-z0-9._/-]+)(?:\^\{(?:commit|tree)\}|[~^][0-9]*)*$/

/** Why a path or pathspec is refused: absolute, a drive, or climbing out with `..`. */
function pathRefusal(arg: string): string | null {
  if (/^[\\/]/.test(arg) || /^[A-Za-z]:/.test(arg)) {
    return `${arg.slice(0, 64)} is an absolute path`
  }
  return arg.split(/[\\/]/).includes('..') ? `${arg.slice(0, 64)} climbs out with ..` : null
}

/** Revisions before `--` and pathspecs after it, for the reads that take both. */
function checkRevisionsAndPaths(
  subcommand: PluginGitSubcommand,
  rest: readonly string[]
): string | null {
  const { before, after } = splitAtDashDash(rest)
  for (const arg of positional(before)) {
    if (subcommand === 'status') {
      const issue = pathRefusal(arg)
      if (issue) {
        return issue
      }
    } else if (!REVISION_LIKE.test(arg) || arg.includes('..') || pathRefusal(arg)) {
      return `${subcommand} takes ${arg.slice(0, 64)} only as a revision (put paths after --)`
    }
  }
  for (const arg of after ?? []) {
    const issue = pathRefusal(arg)
    if (issue) {
      return issue
    }
  }
  if (
    subcommand === 'diff' &&
    !before.some((arg) => arg === '--cached' || arg === '--staged') &&
    !positional(before).some((arg) => DIFF_REVISION.test(arg))
  ) {
    return 'diff needs a commit, tree or --cached, so it never compares two paths'
  }
  return null
}

/** Pathspecs of `add` and `restore`, wherever they stand. */
function checkPathspecs(rest: readonly string[]): string | null {
  for (const arg of rest) {
    if (arg !== '--' && !arg.startsWith('-')) {
      const issue = pathRefusal(arg)
      if (issue) {
        return issue
      }
    }
  }
  return null
}

function checkReadTree(rest: readonly string[]): string | null {
  if (rest.length === 1 && (rest[0] === '--empty' || !rest[0].startsWith('-'))) {
    return null
  }
  return 'read-tree takes one tree and no option (it never updates the working tree)'
}

function checkCommitTree(rest: readonly string[]): string | null {
  let trees = 0
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]
    if (arg === '-p' || arg === '-m') {
      if (index + 1 >= rest.length) {
        return `commit-tree ${arg} needs a value`
      }
      if (arg === '-p' && rest[index + 1].startsWith('-')) {
        return 'commit-tree -p needs a commit'
      }
      index += 1
    } else if (arg === '--no-gpg-sign') {
      continue
    } else if (arg.startsWith('-')) {
      return `commit-tree does not take ${optionName(arg)}`
    } else {
      trees += 1
    }
  }
  return trees === 1 ? null : 'commit-tree takes exactly one tree'
}

const ADD_OPTIONS = new Set(['-A', '--all', '--ignore-errors'])
const RESTORE_OPTIONS = new Set(['--source', '--worktree', '-W', '--quiet', '-q'])

function checkRestore(rest: readonly string[]): string | null {
  const { before } = splitAtDashDash(rest)
  const issue = onlyOptions(before, RESTORE_OPTIONS, 'restore')
  if (issue) {
    return issue
  }
  const source = before.find((arg) => arg.startsWith('--source'))
  return source && !/^--source=[^-]/.test(source) ? 'restore needs --source=<commit>' : null
}

function checkWorktree(rest: readonly string[]): string | null {
  const [action, ...more] = rest
  return action === 'list' && more.every((arg) => arg === '--porcelain' || arg === '-z')
    ? null
    : 'worktree only lists (create worktrees with Orca)'
}

const NO_OPTIONS: ReadonlySet<string> = new Set()
const EXACT_OPTIONS: Partial<Record<PluginGitSubcommand, ReadonlySet<string>>> = {
  remote: new Set(['--push', '--all', '--verbose']),
  fetch: FETCH_OPTIONS,
  push: PUSH_OPTIONS,
  'ls-remote': LS_REMOTE_OPTIONS,
  add: ADD_OPTIONS,
  restore: RESTORE_OPTIONS
}

/** Options a subcommand allows by exact name, exempt from the abbreviation check. */
function exactOptionsFor(subcommand: PluginGitSubcommand): ReadonlySet<string> {
  return EXACT_OPTIONS[subcommand] ?? NO_OPTIONS
}

function subcommandRefusal(
  subcommand: PluginGitSubcommand,
  rest: readonly string[],
  tempIndex: boolean
): string | null {
  switch (subcommand) {
    case 'config':
      return checkConfig(rest)
    case 'remote':
      return checkRemote(rest)
    case 'read-tree':
      return tempIndex ? checkReadTree(rest) : 'read-tree runs only in a temporary index'
    case 'add':
      return tempIndex
        ? (onlyOptions(splitAtDashDash(rest).before, ADD_OPTIONS, 'add') ?? checkPathspecs(rest))
        : 'add runs only in a temporary index'
    case 'write-tree':
      return rest.length === 0 ? null : 'write-tree takes no argument'
    case 'commit-tree':
      return checkCommitTree(rest)
    case 'fetch':
      return checkFetch(rest)
    case 'push':
      return checkPush(rest)
    case 'ls-remote':
      return checkLsRemote(rest)
    case 'update-ref':
      return checkUpdateRef(rest)
    case 'restore':
      return checkRestore(rest) ?? checkPathspecs(rest)
    case 'worktree':
      return checkWorktree(rest)
    case 'rev-parse':
    case 'status':
    case 'diff':
    case 'diff-tree':
    case 'ls-tree':
    case 'cat-file':
    case 'rev-list':
    case 'log':
    case 'merge-base':
      return checkRevisionsAndPaths(subcommand, rest)
  }
}

/** Whether one step may run; `tempIndex` says whether the batch runs in a temporary index. */
export function checkPluginGitStep(
  args: readonly string[],
  options: { tempIndex: boolean }
): PluginGitStepVerdict {
  const [subcommand, ...rest] = args
  if (args.length === 0 || args.length > PLUGIN_GIT_MAX_ARGS) {
    return refuse(`a step has 1 to ${PLUGIN_GIT_MAX_ARGS} arguments`)
  }
  if (!isSubcommand(subcommand)) {
    return refuse(`git ${String(subcommand).slice(0, 32)} is not allowed`)
  }
  const exactOptions = exactOptionsFor(subcommand)
  let afterDashDash = false
  for (const arg of rest) {
    const issue = globalRefusal(arg, !afterDashDash && arg.startsWith('-'), exactOptions)
    if (issue) {
      return refuse(issue)
    }
    afterDashDash ||= arg === '--'
  }
  const issue = subcommandRefusal(subcommand, rest, options.tempIndex)
  if (issue) {
    return refuse(issue)
  }
  if (!isPluginGitNetworkStep(subcommand)) {
    return { ok: true, subcommand }
  }
  const parsed = remoteAndRefspecs(rest, exactOptionsFor(subcommand), subcommand)
  return typeof parsed === 'string'
    ? refuse(parsed)
    : { ok: true, subcommand, remote: parsed.remote }
}
