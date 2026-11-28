import type { PluginGitSubcommand } from './plugin-git-step-args'

/** Steps that read or write over the network, whose remote must be configured. */
export function isPluginGitNetworkStep(subcommand: PluginGitSubcommand): boolean {
  return subcommand === 'fetch' || subcommand === 'push' || subcommand === 'ls-remote'
}

/**
 * Config every step runs with, above every config file: no ext transport, no fsmonitor program,
 * no pager, no background gc or maintenance, no signing or signature program, no submodule
 * recursion, and no hooks at all (push included: a hook path inside the worktree could hold
 * code that arrived in a handover). The hooks path names a folder that never exists.
 */
function pluginGitForcedConfig(noHooksPath: string): string[] {
  return [
    ['protocol.ext.allow', 'never'],
    ['core.fsmonitor', 'false'],
    ['core.pager', 'cat'],
    ['gc.auto', '0'],
    ['maintenance.auto', 'false'],
    ['core.hooksPath', noHooksPath],
    ['log.showSignature', 'false'],
    ['commit.gpgSign', 'false'],
    ['push.gpgSign', 'false'],
    ['gpg.program', 'false'],
    ['gpg.ssh.program', 'false'],
    ['gpg.x509.program', 'false'],
    ['submodule.recurse', 'false'],
    ['fetch.recurseSubmodules', 'false'],
    ['push.recurseSubmodules', 'no']
  ].flatMap(([key, value]) => ['-c', `${key}=${value}`])
}

/** The identity a capture commit gets on a host where git has none; never the plugin's choice. */
export const PLUGIN_GIT_NEUTRAL_IDENTITY = [
  'user.name=Orca Handover',
  'user.email=handover@orca.invalid'
]

/**
 * The argv git runs for a checked step: forced config, the subcommand, forced options, the rest.
 * `neutralIdentity` (for `commit-tree` where no user.name or user.email is set) adds Orca's own.
 */
export function pluginGitStepArgv(
  subcommand: PluginGitSubcommand,
  rest: readonly string[],
  noHooksPath: string,
  options: { neutralIdentity?: boolean } = {}
): string[] {
  const identity =
    options.neutralIdentity && subcommand === 'commit-tree'
      ? PLUGIN_GIT_NEUTRAL_IDENTITY.flatMap((entry) => ['-c', entry])
      : []
  return [
    ...pluginGitForcedConfig(noHooksPath),
    ...identity,
    subcommand,
    ...pluginGitStepForcedOptions(subcommand),
    ...rest
  ]
}

/**
 * Repository-local config naming a program an allowed step could run that no forced value above
 * overrides: an SSH command, proxy or askpass, editors, pagers, credential helpers, filters `add`
 * and `restore` run, diff and merge drivers, submodule update commands, alternate-refs and
 * pack-objects hooks, remote helpers and protocol policy. A step batch refuses a repository
 * that sets any; what is forced (hooks, fsmonitor, signing) is not refused, so a husky
 * `core.hooksPath` still works for the person's own git.
 */
export const PLUGIN_GIT_REFUSED_LOCAL_CONFIG = `^(${[
  'core\\.(sshcommand|gitproxy|askpass|editor|alternaterefscommand)',
  'sequence\\.editor',
  'pager\\..*',
  'credential\\..*',
  'filter\\..*\\.(clean|smudge|process)',
  'diff\\.external',
  'diff\\..*\\.(command|textconv)',
  'merge\\..*\\.driver',
  'submodule\\..*\\.update',
  'uploadpack\\.packobjectshook',
  'protocol\\..*',
  'remote\\..*\\.(uploadpack|receivepack|vcs|proxy)'
].join('|')})$`

/** Options Orca adds after the subcommand, so a configured external diff, text conversion or
 *  signing key never runs. */
const FORCED_OPTIONS: Partial<Record<PluginGitSubcommand, readonly string[]>> = {
  diff: ['--no-ext-diff', '--no-textconv'],
  log: ['--no-ext-diff', '--no-textconv'],
  'commit-tree': ['--no-gpg-sign'],
  fetch: ['--no-recurse-submodules'],
  push: ['--no-recurse-submodules']
}

function pluginGitStepForcedOptions(subcommand: PluginGitSubcommand): readonly string[] {
  return FORCED_OPTIONS[subcommand] ?? []
}
