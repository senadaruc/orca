import { Readable } from 'node:stream'
import type { runProcess } from '@orca/process-host'
import type { SshConnection } from '../ssh/connection/ssh-connection'
import type { execCommand } from '../ssh/remote-exec/remote-exec-command'
import { isSshCommandExitError, isSshExecTimeout } from '../ssh/remote-exec/remote-exec-command'
import {
  grazrLocalInvocation,
  grazrOrgExportArgs,
  grazrRemoteCommand,
  type GrazrVerb
} from './grazr-engine-command'
import { GrazrKeyDocument, redactGrazrKeys } from './grazr-pool-key-document'

export type GrazrRunResult = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnError: string | null
}

// The narrow shape the engine needs: command execution plus the engine upload.
export type GrazrSshConnection = Parameters<typeof execCommand>[0] &
  Pick<SshConnection, 'uploadDirectory'>

export type GrazrRunTarget = { kind: 'local' } | { kind: 'ssh'; connection: GrazrSshConnection }

/** An `org export` run. A failure carries no stdout at all, and its stderr only redacted. */
export type GrazrKeyExport =
  | { kind: 'exported'; document: GrazrKeyDocument; notes: string[] }
  | { kind: 'failed'; result: GrazrRunResult }

export type GrazrEngineRunner = {
  runLocal(verb: GrazrVerb, args: readonly string[], timeoutMs: number): Promise<GrazrRunResult>
  runSsh(
    connection: GrazrSshConnection,
    verb: GrazrVerb,
    args: readonly string[],
    timeoutMs: number
  ): Promise<GrazrRunResult>
  /** The verb with `input` on its stdin; the input appears in no result or message. */
  runWithInput(
    target: GrazrRunTarget,
    verb: GrazrVerb,
    args: readonly string[],
    input: Uint8Array,
    timeoutMs: number
  ): Promise<GrazrRunResult>
  /** `org export`: its stdout, the keys, comes back only as a GrazrKeyDocument. */
  exportKeys(
    target: GrazrRunTarget,
    labels: readonly string[] | 'all',
    timeoutMs: number
  ): Promise<GrazrKeyExport>
}

export type GrazrEngineRunnerDeps = {
  runProcess: typeof runProcess
  execCommand: typeof execCommand
  homedir: () => string
  platform: NodeJS.Platform
}

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// Drops the echoed command, which carries the account name, and keeps only the remote output.
const EXIT_ERROR_PREFIX = /^Command ".*?" failed \(exit -?\d+\): /
const commandOutput = (message: string): string => message.replace(EXIT_ERROR_PREFIX, '')

const NO_OUTPUT: Pick<GrazrRunResult, 'stdout' | 'stderr' | 'timedOut' | 'spawnError'> = {
  stdout: '',
  stderr: '',
  timedOut: false,
  spawnError: null
}

const EXPORT_REFUSED: GrazrRunResult = {
  ...NO_OUTPUT,
  code: null,
  spawnError: 'org export runs only through exportKeys'
}

const isExport = (verb: GrazrVerb, args: readonly string[]): boolean =>
  verb === 'org' && args[0] === 'export'

// The engine says on stderr which organizations it left out; it never puts a key there.
const engineNotes = (stderr: string): string[] =>
  redactGrazrKeys(stderr)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('grazr: '))
    .map((line) => line.slice('grazr: '.length))

// An ssh exit error's message is stderr then stdout; the stdout part is cut off before anything reads it.
function exitStderr(message: string, stdout: string): string {
  const output = commandOutput(message).trimEnd()
  const tail = stdout.trim()
  return tail !== '' && output.endsWith(tail) ? output.slice(0, -tail.length) : output
}

export function createGrazrEngineRunner(deps: GrazrEngineRunnerDeps): GrazrEngineRunner {
  async function local(
    verb: GrazrVerb,
    args: readonly string[],
    timeoutMs: number,
    input?: Uint8Array
  ): Promise<GrazrRunResult> {
    const invocation = grazrLocalInvocation(verb, args, deps.homedir(), deps.platform)
    try {
      // The engine needs PATH and HOME, so the GRAZR variables are layered over the parent env.
      const result = await deps.runProcess({
        program: invocation.program,
        args: invocation.args,
        env: { ...process.env, ...invocation.env },
        timeoutMs,
        ...(input ? { input } : {})
      })
      return {
        code: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        timedOut: result.timedOut,
        spawnError: null
      }
    } catch (error) {
      return { ...NO_OUTPUT, code: null, spawnError: describeError(error) }
    }
  }

  async function ssh(
    connection: GrazrSshConnection,
    verb: GrazrVerb,
    args: readonly string[],
    timeoutMs: number,
    input?: Uint8Array
  ): Promise<GrazrRunResult> {
    try {
      const stdout = await deps.execCommand(connection, grazrRemoteCommand(verb, args), {
        timeoutMs,
        ...(input ? { stdin: Readable.from([input], { objectMode: false }) } : {})
      })
      return { ...NO_OUTPUT, code: 0, stdout }
    } catch (error) {
      if (isSshExecTimeout(error)) {
        return { ...NO_OUTPUT, code: null, timedOut: true }
      }
      if (isSshCommandExitError(error)) {
        return {
          ...NO_OUTPUT,
          code: error.exitCode,
          stdout: error.stdout,
          stderr: commandOutput(error.message)
        }
      }
      return { ...NO_OUTPUT, code: null, spawnError: describeError(error) }
    }
  }

  async function exportLocal(args: string[], timeoutMs: number): Promise<GrazrKeyExport> {
    const invocation = grazrLocalInvocation('org', args, deps.homedir(), deps.platform)
    let result: Awaited<ReturnType<typeof runProcess>>
    try {
      result = await deps.runProcess({
        program: invocation.program,
        args: invocation.args,
        env: { ...process.env, ...invocation.env },
        timeoutMs,
        // Bytes, so the document can be zeroed; a string could not be.
        captureStdoutAsBytes: true
      })
    } catch (error) {
      return {
        kind: 'failed',
        result: { ...NO_OUTPUT, code: null, spawnError: describeError(error) }
      }
    }
    const bytes = result.stdoutBytes ?? Buffer.alloc(0)
    const document = new GrazrKeyDocument(bytes)
    if (result.code === 0 && !result.timedOut && !document.isEmpty()) {
      return { kind: 'exported', document, notes: engineNotes(result.stderr) }
    }
    document.zero()
    return {
      kind: 'failed',
      result: {
        ...NO_OUTPUT,
        code: result.code,
        stderr: redactGrazrKeys(result.stderr),
        timedOut: result.timedOut
      }
    }
  }

  async function exportSsh(
    connection: GrazrSshConnection,
    args: string[],
    timeoutMs: number
  ): Promise<GrazrKeyExport> {
    let stderr = ''
    try {
      const stdout = await deps.execCommand(connection, grazrRemoteCommand('org', args), {
        timeoutMs,
        onStderr: (text) => {
          stderr = text
        }
      })
      // ssh hands stdout over as a string, which cannot be zeroed; the copy here can.
      const document = new GrazrKeyDocument(Buffer.from(stdout, 'utf8'))
      if (document.isEmpty()) {
        return {
          kind: 'failed',
          result: { ...NO_OUTPUT, code: 0, stderr: redactGrazrKeys(stderr) }
        }
      }
      return { kind: 'exported', document, notes: engineNotes(stderr) }
    } catch (error) {
      if (isSshExecTimeout(error)) {
        return { kind: 'failed', result: { ...NO_OUTPUT, code: null, timedOut: true } }
      }
      if (isSshCommandExitError(error)) {
        return {
          kind: 'failed',
          result: {
            ...NO_OUTPUT,
            code: error.exitCode,
            stderr: redactGrazrKeys(exitStderr(error.message, error.stdout))
          }
        }
      }
      return {
        kind: 'failed',
        result: { ...NO_OUTPUT, code: null, spawnError: redactGrazrKeys(describeError(error)) }
      }
    }
  }

  return {
    runLocal: (verb, args, timeoutMs) =>
      isExport(verb, args) ? Promise.resolve(EXPORT_REFUSED) : local(verb, args, timeoutMs),
    runSsh: (connection, verb, args, timeoutMs) =>
      isExport(verb, args)
        ? Promise.resolve(EXPORT_REFUSED)
        : ssh(connection, verb, args, timeoutMs),
    runWithInput(target, verb, args, input, timeoutMs) {
      if (isExport(verb, args)) {
        return Promise.resolve(EXPORT_REFUSED)
      }
      return target.kind === 'local'
        ? local(verb, args, timeoutMs, input)
        : ssh(target.connection, verb, args, timeoutMs, input)
    },
    exportKeys(target, labels, timeoutMs) {
      const args = grazrOrgExportArgs(labels)
      return target.kind === 'local'
        ? exportLocal(args, timeoutMs)
        : exportSsh(target.connection, args, timeoutMs)
    }
  }
}
