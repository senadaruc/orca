// @protected-copy: the no-paid-credits attestation API mode relies on.
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import {
  grazrApiModeAttestConfirm,
  grazrApiModeAttestEffect,
  grazrApiModeAttestStatement,
  grazrApiModeAttestTitle
} from './grazr-api-mode-copy'

export function GrazrApiModeAttestDialog({
  label,
  busy,
  onConfirm,
  onOpenBilling,
  onClose
}: {
  label: string
  busy: boolean
  onConfirm: () => Promise<boolean>
  onOpenBilling: () => void
  onClose: () => void
}): React.JSX.Element {
  async function confirm(): Promise<void> {
    if (await onConfirm()) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        // An attestation is read, not confirmed with Enter, so neither the link nor Confirm takes focus.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{grazrApiModeAttestTitle(label)}</DialogTitle>
          <DialogDescription>{grazrApiModeAttestStatement(label)}</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          {grazrApiModeAttestEffect()}{' '}
          <Button
            type="button"
            variant="link"
            size="inline"
            className="h-auto"
            onClick={onOpenBilling}
          >
            {translate('grazr.dialog.credits.checkBilling', 'Check on the Console')}
          </Button>
        </p>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {translate('grazr.dialog.credits.cancel', 'Cancel')}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void confirm()}>
            {grazrApiModeAttestConfirm()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
