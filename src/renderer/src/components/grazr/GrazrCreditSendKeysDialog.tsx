import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import type {
  GrazrPoolSendKeysRequest,
  GrazrPoolSendKeysResult,
  GrazrPoolTargetResult
} from '../../../../shared/grazr-api-types'
import { grazrHostKey } from '../../../../shared/grazr-host'
import type {
  GrazrPoolHostView,
  GrazrPoolOrganizationView
} from '../../../../shared/grazr-pool-view'

/** The hosts that can take the organization's key: they run the pool and do not hold it yet. */
export function grazrCreditKeyTargets(
  organization: GrazrPoolOrganizationView,
  hosts: readonly GrazrPoolHostView[]
): GrazrPoolHostView[] {
  return hosts.filter(
    (host) =>
      (host.status === 'pool' || host.status === 'empty') &&
      !organization.hosts.some((held) => held.hostKey === host.hostKey && held.keyPresent)
  )
}

function targetLine(target: GrazrPoolTargetResult): string {
  if (!target.outcome.ok) {
    return target.outcome.message
  }
  const result = target.outcome.organizations[0]?.result
  if (result === 'unchanged') {
    return translate('grazr.dialog.credits.send.unchanged', 'Already had this key')
  }
  if (result === 'skipped') {
    return translate('grazr.dialog.credits.send.skipped', 'Skipped')
  }
  return translate('grazr.dialog.credits.send.stored', 'Key stored')
}

export function GrazrCreditSendKeysDialog({
  organization,
  hosts,
  busy,
  onSend,
  onClose
}: {
  organization: GrazrPoolOrganizationView
  hosts: readonly GrazrPoolHostView[]
  busy: boolean
  onSend: (request: GrazrPoolSendKeysRequest) => Promise<GrazrPoolSendKeysResult | null>
  onClose: () => void
}): React.JSX.Element {
  const source = organization.hosts.find((host) => host.keyPresent)
  const targets = grazrCreditKeyTargets(organization, hosts)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(targets.map((t) => t.hostKey)))
  const [sourceProblem, setSourceProblem] = useState<string | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [results, setResults] = useState<ReadonlyMap<string, GrazrPoolTargetResult>>(new Map())

  async function send(chosen: readonly GrazrPoolHostView[], store?: 'file'): Promise<void> {
    if (!source) {
      return
    }
    const result = await onSend({
      fromHost: source.host,
      toHosts: chosen.map((host) => host.host),
      labels: [source.label],
      ...(store ? { store } : {})
    })
    if (!result) {
      return
    }
    setSourceProblem(result.source.ok ? null : result.source.message)
    setNotes(result.source.ok ? result.source.notes : [])
    setResults((previous) => {
      const next = new Map(previous)
      for (const target of result.targets) {
        next.set(grazrHostKey(target.host), target)
      }
      return next
    })
  }

  const chosen = targets.filter((host) => picked.has(host.hostKey))

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {translate('grazr.dialog.credits.send.title', 'Send key to hosts')}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.credits.send.description',
              'Copies the key of {{label}} from {{host}} to the hosts below, so they can run headless jobs on it.',
              { label: organization.label, host: source?.hostLabel ?? '' }
            )}
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {targets.map((host) => {
            const result = results.get(host.hostKey)
            const failure = result && !result.outcome.ok ? result.outcome : null
            const needsFile =
              failure !== null &&
              (failure.reason === 'keychain-locked' || failure.reason === 'no-keychain')
            return (
              <li key={host.hostKey} className="space-y-1 text-sm">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={picked.has(host.hostKey)}
                    disabled={result?.outcome.ok === true}
                    onCheckedChange={(checked) =>
                      setPicked((current) => {
                        const next = new Set(current)
                        if (checked === true) {
                          next.add(host.hostKey)
                        } else {
                          next.delete(host.hostKey)
                        }
                        return next
                      })
                    }
                  />
                  {host.hostLabel}
                </label>
                {result && (
                  <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
                    <span className={failure ? 'text-destructive' : 'text-muted-foreground'}>
                      {targetLine(result)}
                    </span>
                    {needsFile && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void send([host], 'file')}
                      >
                        {translate(
                          'grazr.dialog.credits.send.useFile',
                          'Store in a file on that host instead'
                        )}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {sourceProblem !== null && <p className="text-xs text-destructive">{sourceProblem}</p>}
        {notes.map((note) => (
          <p key={note} className="text-xs text-muted-foreground">
            {note}
          </p>
        ))}
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {translate('grazr.dialog.credits.done', 'Done')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || source === undefined || chosen.length === 0}
            onClick={() => void send(chosen)}
          >
            {translate('grazr.dialog.credits.send.confirm', 'Send key')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
