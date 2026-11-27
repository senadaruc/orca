import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { translate } from '@/i18n/i18n'
import type { GrazrPoolSetRequest } from '../../../../shared/grazr-api-types'
import { GrazrPoolSettingSchema } from '../../../../shared/grazr-pool-fields'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import { creditAmountInput, renewalDayOf } from './grazr-credit-format'

type Draft = {
  grant: string
  renewsDay: string
  reserve: string
  label: string
  enabled: boolean
}

const isValid = (field: 'grant' | 'renews-day' | 'reserve' | 'label', value: string): boolean =>
  GrazrPoolSettingSchema.safeParse({ field, value: value.trim() }).success

// Shared figures go to every host; reserve, enabled and label only to the host picked, label last
// because the later requests of that host still name it by the old label.
export function grazrCreditEditRequests(
  organization: GrazrPoolOrganizationView,
  hostKey: string,
  draft: Draft
): GrazrPoolSetRequest[] {
  const member = organization.hosts.find((host) => host.hostKey === hostKey)
  const requests: GrazrPoolSetRequest[] = []
  const shared = (field: 'grant' | 'renews-day', value: string, before: string): void => {
    if (value.trim() !== before) {
      requests.push({ scope: 'all', organizationKey: organization.key, field, value: value.trim() })
    }
  }
  shared('grant', draft.grant, creditAmountInput(organization.grantUsd))
  shared('renews-day', draft.renewsDay, renewalDayOf(organization.renewsAt))
  if (member) {
    const own = (field: 'reserve' | 'enabled' | 'label', value: string, before: string): void => {
      if (value.trim() !== before) {
        requests.push({
          scope: 'host',
          host: member.host,
          label: member.label,
          field,
          value: value.trim()
        })
      }
    }
    own('reserve', draft.reserve, creditAmountInput(organization.reserveUsd))
    own('enabled', draft.enabled ? 'on' : 'off', member.state === 'disabled' ? 'off' : 'on')
    own('label', draft.label, member.label)
  }
  return requests
}

export function GrazrCreditEditDialog({
  organization,
  busy,
  onSave,
  onClose
}: {
  organization: GrazrPoolOrganizationView
  busy: boolean
  onSave: (requests: GrazrPoolSetRequest[]) => Promise<boolean>
  onClose: () => void
}): React.JSX.Element {
  const [hostKey, setHostKey] = useState(organization.hosts[0]?.hostKey ?? '')
  const member = organization.hosts.find((host) => host.hostKey === hostKey)
  const [draft, setDraft] = useState<Draft>({
    grant: creditAmountInput(organization.grantUsd),
    renewsDay: renewalDayOf(organization.renewsAt),
    reserve: creditAmountInput(organization.reserveUsd),
    label: member?.label ?? organization.label,
    enabled: member?.state !== 'disabled'
  })
  const valid =
    isValid('grant', draft.grant) &&
    isValid('renews-day', draft.renewsDay) &&
    isValid('reserve', draft.reserve) &&
    isValid('label', draft.label)
  const requests = grazrCreditEditRequests(organization, hostKey, draft)

  function pickHost(key: string): void {
    const next = organization.hosts.find((host) => host.hostKey === key)
    setHostKey(key)
    setDraft((current) => ({
      ...current,
      label: next?.label ?? current.label,
      enabled: next?.state !== 'disabled'
    }))
  }

  const field = (
    id: string,
    label: string,
    key: 'grant' | 'renewsDay' | 'reserve' | 'label',
    ok: boolean,
    inputMode: 'decimal' | 'numeric' | 'text'
  ): React.JSX.Element => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode={inputMode}
        value={draft[key]}
        aria-invalid={!ok}
        onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
      />
    </div>
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {translate('grazr.dialog.credits.edit.title', 'Edit organization')}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.credits.edit.description',
              'The grant and renewal day apply on every host. Reserve, label and enabled apply on one host.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (valid && requests.length > 0) {
              void onSave(requests).then((ok) => ok && onClose())
            }
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            {field(
              'grazr-credit-grant',
              translate('grazr.dialog.credits.edit.grant', 'Monthly grant (USD)'),
              'grant',
              isValid('grant', draft.grant),
              'decimal'
            )}
            {field(
              'grazr-credit-renews-day',
              translate('grazr.dialog.credits.edit.renewsDay', 'Renewal day of the month'),
              'renewsDay',
              isValid('renews-day', draft.renewsDay),
              'numeric'
            )}
          </div>
          {organization.hosts.length > 1 && (
            <div className="space-y-1">
              <Label>{translate('grazr.dialog.credits.edit.host', 'Host')}</Label>
              <Select value={hostKey} onValueChange={pickHost}>
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {organization.hosts.map((host) => (
                    <SelectItem key={host.hostKey} value={host.hostKey}>
                      {host.hostLabel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {field(
              'grazr-credit-reserve',
              translate('grazr.dialog.credits.edit.reserve', 'Reserve (USD)'),
              'reserve',
              isValid('reserve', draft.reserve),
              'decimal'
            )}
            {field(
              'grazr-credit-label',
              translate('grazr.dialog.credits.edit.label', 'Label'),
              'label',
              isValid('label', draft.label),
              'text'
            )}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>{translate('grazr.dialog.credits.edit.enabled', 'Use for headless runs')}</span>
            <Switch
              checked={draft.enabled}
              onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {translate('grazr.dialog.credits.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!valid || busy || requests.length === 0}>
              {translate('grazr.dialog.credits.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
