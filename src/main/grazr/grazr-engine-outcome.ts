import type { GrazrActionResult, GrazrHostOutcome } from '../../shared/grazr-api-types'
import { parseGrazrStatusReport } from '../../shared/grazr-status-report'
import { translateMain } from '../i18n/main-i18n'
import type { GrazrRunResult } from './grazr-engine-runner'

export type GrazrFailure = {
  kind: 'timeout' | 'not-deployed' | 'missing-python' | 'unreachable' | 'engine' | 'exit'
  detail: string
}

const ENGINE_PREFIX = 'grazr: '

const lines = (text: string): string[] => text.split('\n')
const firstLine = (text: string): string =>
  lines(text)
    .map((line) => line.trim())
    .find(Boolean) ?? ''
const lastLine = (text: string): string =>
  lines(text)
    .toReversed()
    .map((line) => line.trim())
    .find(Boolean) ?? ''

function engineLine(result: GrazrRunResult): string | null {
  for (const text of [result.stdout, result.stderr]) {
    const line = lines(text).find((candidate) => candidate.startsWith(ENGINE_PREFIX))
    if (line !== undefined) {
      return line.slice(ENGINE_PREFIX.length).trim()
    }
  }
  return null
}

// Ordered by specificity: a timeout hides everything, and an engine line beats a bare exit code.
export function classifyGrazrOutcome(result: GrazrRunResult, remote: boolean): GrazrFailure | null {
  if (result.timedOut) {
    return { kind: 'timeout', detail: 'timed out' }
  }
  if (result.code === 0) {
    return null
  }
  if (result.spawnError?.includes('ENOENT') || result.code === 127) {
    return { kind: 'missing-python', detail: firstLine(result.stderr) || (result.spawnError ?? '') }
  }
  // Other spawn failures (EACCES, EMFILE) have no exit code, so the message is the only detail.
  if (result.spawnError !== null) {
    return { kind: 'exit', detail: result.spawnError }
  }
  if (remote && result.code === 255) {
    return { kind: 'unreachable', detail: lastLine(result.stderr) }
  }
  // Python exits 2 when the engine file is missing, so the host has not had grazr installed yet.
  if (result.code === 2 && /can't open file|No such file/.test(result.stderr)) {
    return { kind: 'not-deployed', detail: lastLine(result.stderr) }
  }
  const engine = engineLine(result)
  if (engine !== null) {
    return { kind: 'engine', detail: engine }
  }
  const status = result.code === null ? 'by signal' : `${result.code}`
  return {
    kind: 'exit',
    detail: `exit ${status}: ${lastLine(result.stderr) || lastLine(result.stdout)}`
  }
}

/** The engine's `--json` reply: the last stdout line that parses as JSON, or null. */
export function grazrJsonReply(stdout: string): unknown {
  const line = lines(stdout)
    .map((candidate) => candidate.trim())
    .findLast((candidate) => candidate.startsWith('{'))
  try {
    return line === undefined ? null : JSON.parse(line)
  } catch {
    return null
  }
}

const FOREIGN_OWNER = 'already belongs'

// A host that cannot run the engine yields no run result, only the reason it could not.
export type GrazrInvocation =
  | { kind: 'blocked'; reason: 'no-ssh-access' | 'unsupported-platform' }
  | { kind: 'ran'; remote: boolean; result: GrazrRunResult }

const messageOf = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')

export function grazrFailureMessage(failure: GrazrFailure): string {
  switch (failure.kind) {
    case 'timeout':
      return translateMain('grazr.main.timedOut', 'The engine timed out.')
    case 'not-deployed':
      return translateMain('grazr.main.notInstalled', 'Grazr is not installed on this host yet.')
    case 'missing-python':
      return translateMain('grazr.main.pythonMissing', 'python3 is not available: {{detail}}', {
        detail: failure.detail
      })
    case 'unreachable':
      return translateMain('grazr.main.unreachable', 'Could not reach the host: {{detail}}', {
        detail: failure.detail
      })
    case 'engine':
    case 'exit':
      return failure.detail
  }
}

export function grazrBlockedMessage(reason: 'no-ssh-access' | 'unsupported-platform'): string {
  return reason === 'unsupported-platform'
    ? translateMain('grazr.main.unsupportedPlatform', 'Grazr is not available on this platform.')
    : translateMain('grazr.main.noSshAccess', 'Connect this host over SSH first.')
}

export function grazrStatusOutcome(result: GrazrRunResult, remote: boolean): GrazrHostOutcome {
  const failure = classifyGrazrOutcome(result, remote)
  if (failure === null) {
    const report = parseGrazrStatusReport(result.stdout)
    return report
      ? { kind: 'ok', report, fetchedAt: Date.now() }
      : {
          kind: 'engine-error',
          message: translateMain(
            'grazr.main.noStatusReport',
            'The engine printed no status report.'
          )
        }
  }
  switch (failure.kind) {
    case 'not-deployed':
      return { kind: 'not-deployed' }
    case 'timeout':
    case 'unreachable':
      return { kind: 'unreachable', message: grazrFailureMessage(failure) }
    case 'missing-python':
    case 'engine':
    case 'exit':
      return { kind: 'engine-error', message: grazrFailureMessage(failure) }
  }
}

export function grazrActionResult(invocation: GrazrInvocation): GrazrActionResult {
  if (invocation.kind === 'blocked') {
    return { ok: false, message: grazrBlockedMessage(invocation.reason) }
  }
  const { result, remote } = invocation
  const failure = classifyGrazrOutcome(result, remote)
  if (failure === null) {
    return { ok: true, message: messageOf(result.stdout) }
  }
  return {
    ok: false,
    foreignOwner: `${result.stdout}\n${result.stderr}`.includes(FOREIGN_OWNER),
    message: grazrFailureMessage(failure)
  }
}
