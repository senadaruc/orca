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
import { translate } from '@/i18n/i18n'
import { GrazrPoolSettingSchema } from '../../../../shared/grazr-pool-fields'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import { creditAmountInput } from './grazr-credit-format'

export function GrazrCreditRemainingDialog({
  organization,
  busy,
  onSubmit,
  onClose
}: {
  organization: GrazrPoolOrganizationView
  busy: boolean
  onSubmit: (value: string) => Promise<boolean>
  onClose: () => void
}): React.JSX.Element {
  const [value, setValue] = useState(creditAmountInput(organization.remainingUsd))
  const valid = GrazrPoolSettingSchema.safeParse({
    field: 'remaining',
    value: value.trim()
  }).success

  async function submit(): Promise<void> {
    if (valid && (await onSubmit(value.trim()))) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {translate('grazr.dialog.credits.remaining.title', 'Set remaining')}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.credits.remaining.description',
              'Enter the balance the Console billing page shows for {{label}}. Grazr counts down from it.',
              { label: organization.label }
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Label htmlFor="grazr-credit-remaining">
            {translate('grazr.dialog.credits.remaining.label', 'Remaining (USD)')}
          </Label>
          <Input
            id="grazr-credit-remaining"
            autoFocus
            inputMode="decimal"
            value={value}
            aria-invalid={!valid}
            onChange={(event) => setValue(event.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {translate('grazr.dialog.credits.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!valid || busy}>
              {translate('grazr.dialog.credits.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
