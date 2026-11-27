import { z } from 'zod'
import type { GrazrPoolHostReading } from '../../shared/grazr-pool-view'
import { translateMain } from '../i18n/main-i18n'
import { grazrOrgArgs } from './grazr-engine-command'
import { grazrJsonReply } from './grazr-engine-outcome'
import { supportsPool } from './grazr-engine-version'
import { buildGrazrPoolMergeDocument } from './grazr-pool-ledger-merge'
import { redactGrazrKeys } from './grazr-pool-key-document'
import type { GrazrService } from './grazr-service'
import type { GrazrSyncDeviceRef } from './grazr-sync-devices'

// Keeps every host's credit pool on the same spend: a round each interval, and one after any pool
// change Orca makes, hands every host the merge entries of all of them (`org merge --stdin`). Each
// engine keeps its own count and takes the larger of every other host's, so the rounds converge.

export type GrazrPoolCoordinatorDeps = {
  grazr: Pick<GrazrService, 'status' | 'onHost'>
  listHosts: () => GrazrSyncDeviceRef[]
  intervalMs: number
  // Schedules one call and hands back its cancel.
  setTimer: (fn: () => void, ms: number) => () => void
}

const MERGE_TIMEOUT_MS = 20_000

const MergeReplySchema = z.union([
  z.object({ ok: z.literal(true), changed: z.array(z.string()).catch([]) }),
  z.object({ ok: z.literal(false), error: z.string().catch('') })
])

export class GrazrPoolCoordinator {
  // Hosts seen with organizations this session: one that drops out makes the totals uncertain.
  private readonly seenWithPool = new Set<string>()
  private readonly lastPushed = new Map<string, string>()
  private readonly problems = new Map<string, string>()
  private loopCancel: (() => void) | null = null
  private running = false
  private runAgain = false
  private disposed = false
  /** The latest round, so a caller can wait for it. */
  pendingRound: Promise<void> = Promise.resolve()

  constructor(private readonly deps: GrazrPoolCoordinatorDeps) {}

  start(): void {
    if (this.disposed || this.loopCancel !== null) {
      return
    }
    let cancelTimer: (() => void) | null = null
    let cancelled = false
    const tick = (): void => {
      if (cancelled || this.disposed) {
        return
      }
      cancelTimer = this.deps.setTimer(() => {
        void this.round().then(tick)
      }, this.deps.intervalMs)
    }
    this.loopCancel = () => {
      cancelled = true
      cancelTimer?.()
    }
    void this.round().then(tick)
  }

  /** A round now, after a change to some host's pool. */
  kick(): void {
    if (!this.disposed) {
      void this.round()
    }
  }

  dispose(): void {
    this.disposed = true
    this.loopCancel?.()
    this.loopCancel = null
  }

  /** Every host that takes part in the pool, read now. A host that could not be read takes part
   *  only when it had organizations earlier this session; one without the engine never does. */
  async readHosts(): Promise<GrazrPoolHostReading[]> {
    const readings = await Promise.all(this.deps.listHosts().map((device) => this.readHost(device)))
    return readings.flatMap((reading) => (reading === null ? [] : [reading]))
  }

  private async readHost(device: GrazrSyncDeviceRef): Promise<GrazrPoolHostReading | null> {
    const base = {
      hostKey: device.key,
      hostLabel: device.name,
      host: device.host,
      local: device.host.kind === 'local',
      mergeProblem: this.problems.get(device.key) ?? null
    }
    let unreachable: string
    try {
      const { outcome } = await this.deps.grazr.status(device.host)
      if (outcome.kind === 'ok') {
        const { version, pool } = outcome.report
        if (!supportsPool(version)) {
          return { ...base, reading: { kind: 'too-old', version } }
        }
        if (pool !== null && pool.organizations.length > 0) {
          this.seenWithPool.add(device.key)
        }
        return { ...base, reading: { kind: 'pool', version, pool } }
      }
      if (outcome.kind === 'not-deployed' || outcome.kind === 'unsupported-platform') {
        return null
      }
      unreachable =
        'message' in outcome
          ? outcome.message
          : translateMain('grazr.main.noSshAccess', 'Connect this host over SSH first.')
    } catch (error) {
      unreachable = error instanceof Error ? error.message : String(error)
    }
    return this.seenWithPool.has(device.key)
      ? { ...base, reading: { kind: 'unreachable', message: unreachable } }
      : null
  }

  // A round already running is not entered again; it runs once more after.
  private round(): Promise<void> {
    if (this.running) {
      this.runAgain = true
      return this.pendingRound
    }
    this.running = true
    this.pendingRound = (async () => {
      try {
        do {
          this.runAgain = false
          await this.pushRound()
        } while (this.runAgain && !this.disposed)
      } finally {
        this.running = false
      }
    })()
    return this.pendingRound
  }

  private async pushRound(): Promise<void> {
    const readings = await this.readHosts()
    const reachable = readings.filter((reading) => reading.reading.kind !== 'unreachable')
    const targets = readings.flatMap((reading) =>
      reading.reading.kind === 'pool' && reading.reading.pool !== null
        ? [{ reading, pool: reading.reading.pool }]
        : []
    )
    if (targets.length === 0 || reachable.length < 2) {
      return
    }
    const document = buildGrazrPoolMergeDocument(targets.map((target) => target.pool))
    if (document === null) {
      return
    }
    const text = JSON.stringify(document)
    await Promise.all(
      targets.map(async ({ reading }) => {
        if (this.disposed || this.lastPushed.get(reading.hostKey) === text) {
          return
        }
        const problem = await this.push(reading, text)
        if (problem === null) {
          this.lastPushed.set(reading.hostKey, text)
          this.problems.delete(reading.hostKey)
        } else {
          this.lastPushed.delete(reading.hostKey)
          this.problems.set(reading.hostKey, problem)
        }
      })
    )
  }

  // Null when the host took the document, else why not.
  private async push(reading: GrazrPoolHostReading, text: string): Promise<string | null> {
    try {
      const outcome = await this.deps.grazr.onHost(reading.host, async (run) => {
        const result = await run.withInput(
          'org',
          grazrOrgArgs({ op: 'merge' }),
          Buffer.from(text, 'utf8'),
          MERGE_TIMEOUT_MS
        )
        const reply = MergeReplySchema.safeParse(grazrJsonReply(result.stdout))
        if (reply.success) {
          return reply.data.ok ? null : reply.data.error
        }
        return (
          run.failureOf(result)?.message ??
          translateMain('grazr.main.noMergeReply', 'The engine printed no merge reply.')
        )
      })
      if (!outcome.ran) {
        return outcome.message
      }
      return outcome.value === null ? null : redactGrazrKeys(outcome.value)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
}
