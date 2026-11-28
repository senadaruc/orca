import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitExecFileAsync } from './runner'
import { extractExecError } from './exec-error'
import { isMaxBufferOverflowError } from './max-buffer-overflow'
import { GitCommandTimeoutError } from '../../shared/git/commands/git-command-timeout'
import { clampUtf8TextPrefix, getUtf8ByteLength } from '../../shared/utf8-byte-limits'
import { checkPluginGitStep } from '../../shared/plugins/workers/plugin-git-step-policy'
import {
  pluginGitStepArgv,
  PLUGIN_GIT_REFUSED_LOCAL_CONFIG
} from '../../shared/plugins/workers/plugin-git-step-argv'
import { isPluginGitUrlConfigKey } from '../../shared/plugins/workers/plugin-git-step-remote-checks'
import type {
  PluginGitStepBatchOutcome,
  PluginGitStepOutcome,
  PluginGitSubcommand
} from '../../shared/plugins/workers/plugin-git-step-args'
import { pluginGitRemoteUrl, withoutUrlCredentials } from '../plugins/workers/plugin-git-remote-url'

/** What a batch's stdout may total in its answer; later steps get what earlier ones left. */
export const PLUGIN_GIT_BATCH_STDOUT_MAX_BYTES = 512 * 1024
export const PLUGIN_GIT_STEP_STDERR_MAX_BYTES = 16 * 1024
const CAPTURE_MAX_BYTES = 8 * 1024 * 1024
const DEFAULT_STEP_TIMEOUT_MS = 120_000

/** A step the policy refuses, or a batch this host cannot run; nothing in the batch ran. */
export class PluginGitStepRefusal extends Error {}

type GitStepInput = { args: string[]; stdin?: string }

/** A remote URL without its credentials; a plain path keeps its text, anything else is dropped. */
function safeRemoteUrl(url: string): string {
  return pluginGitRemoteUrl(url) ?? (url.includes('@') || url.includes('://') ? '' : url)
}

/** `remote` and remote-URL `config` output with every URL's credentials removed. */
/** A step's stdout with no URL credential left, whatever the step printed. */
function cleanStdout(subcommand: PluginGitSubcommand, rest: string[], stdout: string): string {
  return withoutUrlCredentials(withoutCredentials(subcommand, rest, stdout))
}

function withoutCredentials(subcommand: PluginGitSubcommand, rest: string[], stdout: string) {
  const urlsOnly =
    (subcommand === 'remote' && rest[0] === 'get-url') ||
    (subcommand === 'config' && rest.some((arg) => isPluginGitUrlConfigKey(arg)))
  if (!urlsOnly && subcommand !== 'remote') {
    return stdout
  }
  return stdout
    .split(/(\n|\0)/)
    .map((part) => {
      if (part === '\n' || part === '\0' || part === '') {
        return part
      }
      if (urlsOnly) {
        return safeRemoteUrl(part)
      }
      // `remote -v`: `<name>\t<url> (fetch)`.
      const listed = /^([^\t]+\t)(\S+)( \((?:fetch|push)\))$/.exec(part)
      return listed ? `${listed[1]}${safeRemoteUrl(listed[2])}${listed[3]}` : part
    })
    .join('')
}

function bounded(text: string, maxBytes: number): { text: string; cut: boolean } {
  return getUtf8ByteLength(text) > maxBytes
    ? { text: clampUtf8TextPrefix(text, maxBytes), cut: true }
    : { text, cut: false }
}

function exitCodeOf(error: unknown): number | null {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return typeof code === 'number' ? code : null
}

function failedStep(
  subcommand: string,
  error: unknown
): Omit<PluginGitStepOutcome, 'stdout'> & {
  rawStdout: string
} {
  const { stdout, stderr } = extractExecError(error)
  const overflow =
    isMaxBufferOverflowError(error) ||
    (typeof error === 'object' && error !== null && 'outputTruncated' in error
      ? error.outputTruncated === true
      : false)
  return {
    subcommand,
    exitCode: overflow ? null : exitCodeOf(error),
    rawStdout: stdout,
    stderr,
    truncated: overflow,
    timedOut: error instanceof GitCommandTimeoutError
  }
}

/** Checks every step before any runs, so a refused batch changes nothing. */
function checkedSteps(steps: readonly GitStepInput[], tempIndex: boolean) {
  return steps.map((step, index) => {
    const verdict = checkPluginGitStep(step.args, { tempIndex })
    if (!verdict.ok) {
      throw new PluginGitStepRefusal(`git_step_refused: step ${index + 1}: ${verdict.reason}`)
    }
    return { ...step, subcommand: verdict.subcommand, remote: verdict.remote }
  })
}

/** Whether git here has both a user.name and a user.email, from any config it reads. */
async function hasGitIdentity(
  run: (args: string[]) => Promise<{ stdout: string }>,
  noHooksPath: string
): Promise<boolean> {
  const set = async (key: string) =>
    run(pluginGitStepArgv('config', ['--get', key], noHooksPath)).then(
      (result) => result.stdout.trim() !== '',
      () => false
    )
  const [name, email] = await Promise.all([set('user.name'), set('user.email')])
  return name && email
}

/**
 * Refuses a repository whose own config (with its includes) names a program an allowed step would
 * run: incoming content cannot write `.git/config`, but a tampered checkout could. Exit 1 means
 * none is set; any other failure leaves the steps to fail on their own.
 */
async function refuseRepositoryPrograms(
  run: (args: string[]) => Promise<{ stdout: string }>,
  noHooksPath: string
): Promise<void> {
  const found = await run(
    pluginGitStepArgv(
      'config',
      ['--local', '--includes', '--name-only', '--get-regexp', PLUGIN_GIT_REFUSED_LOCAL_CONFIG],
      noHooksPath
    )
  ).then(
    (result) => result.stdout.split('\n').filter(Boolean),
    () => []
  )
  if (found.length > 0) {
    throw new PluginGitStepRefusal(
      `repo_config_refused: this repository's own config sets ${found.slice(0, 5).join(', ')}`
    )
  }
}

/**
 * Runs allowlisted git steps in `cwd`, in order, through Orca's git runner (so WSL routing,
 * credential-prompt guards and the SSH batch-mode policy apply), and stops at the first that
 * fails. A network step's remote must be configured in the repository. With `tempIndex`, every
 * step sees `GIT_INDEX_FILE` set to a fresh file this host removes afterwards.
 */
export async function runPluginGitSteps(input: {
  cwd: string
  wslDistro?: string
  steps: readonly GitStepInput[]
  tempIndex?: boolean
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<PluginGitStepBatchOutcome> {
  const tempIndex = input.tempIndex === true
  const steps = checkedSteps(input.steps, tempIndex)
  if (tempIndex && input.wslDistro) {
    // Why: the index would live on Windows while git runs in the distro.
    throw new PluginGitStepRefusal(
      'temp_index_unavailable: a temporary index is not supported for WSL projects on this host'
    )
  }
  const timeout = input.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS
  const noHooksPath = join(tmpdir(), `orca-no-hooks-${randomUUID()}`)
  const indexDir = tempIndex ? await mkdtemp(join(tmpdir(), 'orca-git-index-')) : null
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    ...(indexDir ? { GIT_INDEX_FILE: join(indexDir, 'index') } : {})
  }
  const run = (args: string[], stdin?: string) =>
    gitExecFileAsync(args, {
      cwd: input.cwd,
      env,
      timeout,
      maxBuffer: CAPTURE_MAX_BYTES,
      ...(input.wslDistro ? { wslDistro: input.wslDistro } : {}),
      ...(stdin === undefined ? {} : { stdin }),
      ...(input.signal ? { signal: input.signal } : {})
    })
  const outcomes: PluginGitStepOutcome[] = []
  let stdoutRoom = PLUGIN_GIT_BATCH_STDOUT_MAX_BYTES
  try {
    await refuseRepositoryPrograms(run, noHooksPath)
    // A remote name git does not know would be read as a path or URL; checked before any step.
    for (const remote of new Set(steps.flatMap((step) => (step.remote ? [step.remote] : [])))) {
      await run(pluginGitStepArgv('config', ['--get', `remote.${remote}.url`], noHooksPath)).catch(
        () => {
          throw new PluginGitStepRefusal(`remote_not_configured: ${remote}`)
        }
      )
    }
    for (const step of steps) {
      input.signal?.throwIfAborted()
      const [, ...rest] = step.args
      let outcome: PluginGitStepOutcome
      try {
        const neutralIdentity =
          step.subcommand === 'commit-tree' && !(await hasGitIdentity(run, noHooksPath))
        const result = await run(
          pluginGitStepArgv(step.subcommand, rest, noHooksPath, { neutralIdentity }),
          step.stdin
        )
        const stdout = bounded(cleanStdout(step.subcommand, rest, result.stdout), stdoutRoom)
        const stderr = bounded(
          withoutUrlCredentials(result.stderr),
          PLUGIN_GIT_STEP_STDERR_MAX_BYTES
        )
        outcome = {
          subcommand: step.subcommand,
          exitCode: 0,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.cut || stderr.cut,
          timedOut: false
        }
      } catch (error) {
        input.signal?.throwIfAborted()
        const { rawStdout, ...failed } = failedStep(step.subcommand, error)
        const stdout = bounded(cleanStdout(step.subcommand, rest, rawStdout), stdoutRoom)
        const stderr = bounded(
          withoutUrlCredentials(failed.stderr),
          PLUGIN_GIT_STEP_STDERR_MAX_BYTES
        )
        outcome = {
          ...failed,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: failed.truncated || stdout.cut || stderr.cut
        }
      }
      stdoutRoom -= getUtf8ByteLength(outcome.stdout)
      outcomes.push(outcome)
      if (outcome.exitCode !== 0) {
        return { steps: outcomes, completed: false }
      }
    }
    return { steps: outcomes, completed: true }
  } finally {
    if (indexDir) {
      await rm(indexDir, { recursive: true, force: true }).catch((error: unknown) => {
        console.warn('[git] could not remove a temporary index:', error)
      })
    }
  }
}
