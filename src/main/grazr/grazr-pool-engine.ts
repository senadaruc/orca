import type { GrazrActionResult } from '../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../shared/grazr-host'
import type { GrazrPoolSetting } from '../../shared/grazr-pool-fields'
import type { GrazrVerb } from './grazr-engine-command'
import type { GrazrFailure } from './grazr-engine-outcome'
import type { GrazrKeyExport, GrazrRunResult } from './grazr-engine-runner'

/** One host's engine, resolved and held in that host's queue for the length of a task. */
export type GrazrHostRun = {
  label: string
  run(verb: GrazrVerb, args: readonly string[], timeoutMs: number): Promise<GrazrRunResult>
  withInput(
    verb: GrazrVerb,
    args: readonly string[],
    input: Uint8Array,
    timeoutMs: number
  ): Promise<GrazrRunResult>
  exportKeys(labels: readonly string[] | 'all', timeoutMs: number): Promise<GrazrKeyExport>
  /** Null when the run succeeded, else why it did not, worded for a person. */
  failureOf(result: GrazrRunResult): { kind: GrazrFailure['kind']; message: string } | null
}

export type GrazrHostBlocked = {
  ran: false
  reason: 'no-ssh-access' | 'unsupported-platform'
  message: string
}

/** The pool's engine verbs, for the main process only: none of these is exposed to a renderer. */
export type GrazrPoolEngine = {
  onHost<T>(
    host: GrazrHostRef,
    task: (run: GrazrHostRun) => Promise<T>
  ): Promise<{ ran: true; value: T } | GrazrHostBlocked>
  setPoolField(
    host: GrazrHostRef,
    label: string,
    setting: GrazrPoolSetting
  ): Promise<GrazrActionResult>
  removePoolOrganization(host: GrazrHostRef, label: string): Promise<GrazrActionResult>
  cliInstall(host: GrazrHostRef): Promise<GrazrActionResult>
}
