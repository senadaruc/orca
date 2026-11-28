import type {
  GrazrHostStatus,
  GrazrPoolTransferFailure,
  GrazrPoolTransferFailureReason
} from '../../shared/grazr-api-types'
import { translateMain } from '../i18n/main-i18n'
import type { GrazrFailure } from './grazr-engine-outcome'
import { supportsPool } from './grazr-engine-version'
import { redactGrazrKeys } from './grazr-pool-key-document'
import type { GrazrHostRun } from './grazr-pool-engine'
import type { GrazrService } from './grazr-service'

// How a pool verb that carries keys fails: a typed reason, and a message with every key redacted.

const KEYCHAIN_REFUSED = 'The keychain would not store'
const NO_KEYCHAIN = 'keeps no keychain'

export const grazrPoolFailure = (
  reason: GrazrPoolTransferFailureReason,
  message: string
): GrazrPoolTransferFailure => ({ ok: false, reason, message: redactGrazrKeys(message) })

function reasonOfRun(kind: GrazrFailure['kind']): GrazrPoolTransferFailureReason {
  switch (kind) {
    case 'timeout':
    case 'unreachable':
      return 'unreachable'
    case 'not-deployed':
      return 'not-deployed'
    case 'missing-python':
    case 'engine':
    case 'exit':
      return 'refused'
  }
}

export function grazrPoolRunFailure(
  run: GrazrHostRun,
  result: Parameters<GrazrHostRun['failureOf']>[0],
  silent: string
): GrazrPoolTransferFailure {
  const found = run.failureOf(result)
  return found === null
    ? grazrPoolFailure('refused', silent)
    : grazrPoolFailure(reasonOfRun(found.kind), found.message)
}

export function grazrPoolRefusalReason(error: string): GrazrPoolTransferFailureReason {
  if (error.includes(KEYCHAIN_REFUSED)) {
    return 'keychain-locked'
  }
  return error.includes(NO_KEYCHAIN) ? 'no-keychain' : 'refused'
}

export const describeGrazrPoolError = (error: unknown): string =>
  redactGrazrKeys(error instanceof Error ? error.message : String(error))

export async function grazrPoolStatusOf(
  grazr: Pick<GrazrService, 'status'>,
  host: Parameters<GrazrService['status']>[0]
): Promise<GrazrHostStatus | null> {
  try {
    return await grazr.status(host)
  } catch {
    return null
  }
}

/** Null when the host runs an engine with the pool, else why it cannot take part. */
export function grazrPoolReadiness(
  status: GrazrHostStatus | null
): GrazrPoolTransferFailure | null {
  if (status === null) {
    return grazrPoolFailure(
      'unreachable',
      translateMain('grazr.main.poolHostUnread', 'Could not read the engine on this host.')
    )
  }
  const { outcome } = status
  switch (outcome.kind) {
    case 'ok':
      return supportsPool(outcome.report.version)
        ? null
        : grazrPoolFailure(
            'engine-too-old',
            translateMain(
              'grazr.main.poolEngineTooOld',
              'The engine on {{host}} ({{version}}) is older than the credit pool. Update it first.',
              { host: status.label, version: outcome.report.version ?? '?' }
            )
          )
    case 'not-deployed':
      return grazrPoolFailure(
        'not-deployed',
        translateMain('grazr.main.notInstalled', 'Grazr is not installed on this host yet.')
      )
    case 'no-ssh-access':
      return grazrPoolFailure(
        'no-ssh-access',
        translateMain('grazr.main.noSshAccess', 'Connect this host over SSH first.')
      )
    case 'unsupported-platform':
      return grazrPoolFailure(
        'unsupported-platform',
        translateMain('grazr.main.unsupportedPlatform', 'Grazr is not available on this platform.')
      )
    case 'unreachable':
    case 'engine-error':
      return grazrPoolFailure('unreachable', outcome.message)
  }
}
