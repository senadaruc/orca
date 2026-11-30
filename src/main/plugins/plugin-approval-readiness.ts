// Why bounded: a reconciliation that never finishes must not hold a call forever.
const APPROVAL_SETTLE_TIMEOUT_MS = 30_000

/**
 * Whether consent and content are reconciled. While a refresh or activation reconciliation is in
 * flight approval is unknown, not revoked: callers that must decide wait for it to settle, then
 * check approval as usual, instead of refusing an approved plugin's first calls.
 */
export class PluginApprovalReadiness {
  private settledNow = false
  private readonly waiters = new Set<() => void>()

  get ready(): boolean {
    return this.settledNow
  }

  pause(): void {
    this.settledNow = false
  }

  resume(): void {
    this.settledNow = true
    for (const wake of this.waiters) {
      wake()
    }
  }

  /** Resolves once reconciled, or when the wait times out or `signal` aborts. */
  settled(signal?: AbortSignal): Promise<void> {
    if (this.settledNow || signal?.aborted) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const wake = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', wake)
        this.waiters.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, APPROVAL_SETTLE_TIMEOUT_MS)
      timer.unref?.()
      signal?.addEventListener('abort', wake, { once: true })
      this.waiters.add(wake)
    })
  }
}
