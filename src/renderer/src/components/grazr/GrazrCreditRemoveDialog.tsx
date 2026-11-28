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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { translate } from '@/i18n/i18n'
import { HostListOverflowNote } from '../host-picker/HostListOverflowNote'
import { HostListSearchField } from '../host-picker/HostListSearchField'
import { useBoundedHostRows } from '../host-picker/use-bounded-host-rows'
import type { GrazrPoolRemoveRequest } from '../../../../shared/grazr-api-types'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'

const ALL_HOSTS = 'all'

export function GrazrCreditRemoveDialog({
  organization,
  busy,
  onRemove,
  onClose
}: {
  organization: GrazrPoolOrganizationView
  busy: boolean
  onRemove: (request: GrazrPoolRemoveRequest) => Promise<boolean>
  onClose: () => void
}): React.JSX.Element {
  const [scope, setScope] = useState(organization.hosts.length > 1 ? ALL_HOSTS : '')
  const single = organization.hosts.length <= 1
  const rows = useBoundedHostRows(
    organization.hosts.map((member) => ({ id: member.hostKey, label: member.hostLabel }))
  )
  const target = single
    ? organization.hosts[0]
    : organization.hosts.find((h) => h.hostKey === scope)

  async function remove(): Promise<void> {
    const request: GrazrPoolRemoveRequest | null =
      !single && scope === ALL_HOSTS
        ? { scope: 'all', organizationKey: organization.key }
        : target
          ? { scope: 'host', host: target.host, label: target.label }
          : null
    if (request && (await onRemove(request))) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {translate('grazr.dialog.credits.remove.title', 'Remove {{label}}?', {
              label: organization.label
            })}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.credits.remove.description',
              "The API key is deleted from that host's store. It stays valid in the Console until you revoke it there."
            )}
          </DialogDescription>
        </DialogHeader>
        {!single && (
          <RadioGroup value={scope} onValueChange={setScope} aria-label={organization.label}>
            <label className="flex items-center gap-2 text-sm">
              <RadioGroupItem value={ALL_HOSTS} />
              {translate('grazr.dialog.credits.remove.allHosts', 'On every host that has it')}
            </label>
            {rows.searchable && <HostListSearchField value={rows.query} onChange={rows.setQuery} />}
            {rows.shown.map((row) => (
              <label key={row.id} className="flex items-center gap-2 text-sm">
                <RadioGroupItem value={row.id} />
                {translate('grazr.dialog.credits.remove.oneHost', 'Only on {{host}}', {
                  host: row.label
                })}
              </label>
            ))}
            <HostListOverflowNote hiddenCount={rows.hiddenCount} />
          </RadioGroup>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {translate('grazr.dialog.credits.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busy || (!single && scope === '')}
            onClick={() => void remove()}
          >
            {translate('grazr.dialog.credits.remove.confirm', 'Remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
