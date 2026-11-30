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

export function GrazrAccountDeleteDialog({
  name,
  hostLabel,
  busy,
  onDelete,
  onClose
}: {
  name: string
  hostLabel: string
  busy: boolean
  onDelete: () => void
  onClose: () => void
}): React.JSX.Element {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            {translate('grazr.dialog.deleteAccountTitle', 'Delete {{account}}?', {
              account: name
            })}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.deleteAccountDescription',
              "Grazr deletes its saved login, pin token and pins for this account on {{host}} and takes it out of the rotation. Claude's own login is not changed. This can't be undone: to use the account again, sign in with Add Account…",
              { host: hostLabel }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {translate('grazr.dialog.credits.cancel', 'Cancel')}
          </Button>
          <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={onDelete}>
            {translate('grazr.dialog.deleteAccountConfirm', 'Delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
