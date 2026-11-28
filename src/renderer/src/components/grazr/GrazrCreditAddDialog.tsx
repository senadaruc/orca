import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  GrazrPoolAddRequest,
  GrazrPoolAddResult,
  GrazrPoolTransferFailure
} from '../../../../shared/grazr-api-types'
import { grazrHostKey, type GrazrHostRef } from '../../../../shared/grazr-host'
import { isGrazrPoolHost, type GrazrPoolView } from '../../../../shared/grazr-pool-view'
import type { GrazrStatusReport } from '../../../../shared/grazr-status-report'
import {
  applyGrazrCreditAddChange,
  grazrCreditAddAccounts,
  grazrCreditAddDraft,
  grazrCreditAddRequest,
  GRAZR_CONSOLE_KEYS_URL,
  type GrazrCreditAddChange
} from './grazr-credit-add-draft'
import { grazrAddedUnattested } from './grazr-api-mode-copy'
import { GrazrCreditAddForm, type GrazrCreditAddFailure } from './GrazrCreditAddForm'

type PoolHost = { hostKey: string; hostLabel: string; host: GrazrHostRef }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failureOf(failure: GrazrPoolTransferFailure, userKey: boolean): GrazrCreditAddFailure {
  const notes: string[] = []
  if (failure.reason === 'engine-too-old') {
    notes.push(
      translate(
        'grazr.dialog.credits.add.updateEngineFirst',
        'Use Update engine… in Claude Accounts for that host, then try again.'
      )
    )
  }
  if (userKey && failure.message.includes('not an Anthropic API key')) {
    notes.push(
      translate(
        'grazr.dialog.credits.add.keyTypeTooNew',
        'This engine version does not accept this key type yet; update the engine.'
      )
    )
  }
  return { message: failure.message, notes }
}

// The hosts an organization can be added to: those running the pool, with the dialog's own first.
function poolHosts(own: PoolHost, view: GrazrPoolView | null): PoolHost[] {
  const capable = (view?.hosts ?? []).filter((h) => h.status === 'pool' || h.status === 'empty')
  const isOwn = (h: PoolHost): boolean => isGrazrPoolHost(h, own.host)
  const ownHost = capable.find(isOwn) ?? own
  return [ownHost, ...capable.filter((h) => !isOwn(h))]
}

// Another host's accounts are read once when it is picked; undefined while that read runs.
function useHostReport(
  picked: PoolHost,
  own: { hostKey: string; report: GrazrStatusReport | null }
): GrazrStatusReport | null | undefined {
  const [read, setRead] = useState<ReadonlyMap<string, GrazrStatusReport | null>>(new Map())
  const requested = useRef(new Set<string>())
  const isOwn = picked.hostKey === own.hostKey
  useEffect(() => {
    if (isOwn || requested.current.has(picked.hostKey)) {
      return
    }
    requested.current.add(picked.hostKey)
    void window.api.grazr
      .status(picked.host)
      .then(
        (status) => (status.outcome.kind === 'ok' ? status.outcome.report : null),
        () => null
      )
      .then((report) => setRead((current) => new Map(current).set(picked.hostKey, report)))
  }, [isOwn, picked])
  return isOwn ? own.report : read.get(picked.hostKey)
}

/** Adds an organization to the pool from a form. The key stays in this dialog's state until it
 *  is sent, and is cleared on submit and on close. */
export function GrazrCreditAddDialog({
  host,
  hostLabel,
  report,
  view,
  busy,
  onAdd,
  onClose
}: {
  host: GrazrHostRef
  hostLabel: string
  /** The dialog's own host's status, so its accounts need no second read. */
  report: GrazrStatusReport | null
  view: GrazrPoolView | null
  busy: boolean
  onAdd: (request: GrazrPoolAddRequest) => Promise<GrazrPoolAddResult | null>
  onClose: () => void
}): React.JSX.Element {
  const ownKey = grazrHostKey(host)
  const hosts = poolHosts({ hostKey: ownKey, hostLabel, host }, view)
  const [hostKey, setHostKey] = useState(hosts[0]?.hostKey ?? ownKey)
  const picked = hosts.find((h) => h.hostKey === hostKey) ?? hosts[0]
  const hostReport = useHostReport(picked, { hostKey: hosts[0]?.hostKey ?? ownKey, report })
  const accounts = useMemo(
    () => (hostReport === undefined ? null : hostReport ? grazrCreditAddAccounts(hostReport) : []),
    [hostReport]
  )
  const labels = useMemo(
    () =>
      new Set([
        ...(hostReport?.pool?.organizations.map((o) => o.label) ?? []),
        ...(view?.organizations.flatMap((o) =>
          o.hosts.filter((h) => h.hostKey === picked.hostKey).map((h) => h.label)
        ) ?? [])
      ]),
    [hostReport, view, picked.hostKey]
  )
  const [draft, setDraft] = useState(() =>
    grazrCreditAddDraft(report ? grazrCreditAddAccounts(report) : [], new Date())
  )
  const [failure, setFailure] = useState<GrazrCreditAddFailure | null>(null)

  const change = (next: GrazrCreditAddChange): void =>
    setDraft((current) => applyGrazrCreditAddChange(current, next, accounts ?? []))

  function pickHost(key: string): void {
    setHostKey(key)
    setFailure(null)
    setDraft((current) => applyGrazrCreditAddChange(current, { field: 'account', value: null }, []))
  }

  function close(): void {
    setDraft((current) => ({ ...current, key: '' }))
    onClose()
  }

  async function submit(): Promise<void> {
    const request = grazrCreditAddRequest(picked.host, draft, labels)
    if (request === null) {
      return
    }
    const userKey = request.key.startsWith('sk-ant-usr-')
    setDraft((current) => ({ ...current, key: '' }))
    setFailure(null)
    const result = await onAdd(request)
    if (result === null) {
      return
    }
    if (result.ok) {
      if (result.attested) {
        toast.success(
          translate('grazr.dialog.credits.add.added', 'Added {{label}}', { label: result.label })
        )
      } else {
        toast.warning(grazrAddedUnattested(result.label))
      }
      onClose()
      return
    }
    setFailure(failureOf(result, userKey))
  }

  return (
    <GrazrCreditAddForm
      hosts={hosts.map((h) => ({ id: h.hostKey, label: h.hostLabel }))}
      hostKey={picked.hostKey}
      onHostChange={pickHost}
      accounts={accounts}
      labels={labels}
      draft={draft}
      onChange={change}
      failure={failure}
      pending={busy}
      onSubmit={() => void submit()}
      onClose={close}
      onOpenKeysPage={() =>
        void window.api.shell
          .openUrl(GRAZR_CONSOLE_KEYS_URL)
          .catch((error) => toast.error(messageOf(error)))
      }
    />
  )
}
