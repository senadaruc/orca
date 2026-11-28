// @protected-copy: turning on API mode, which can spend an organization's credits on sessions.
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
import type { GrazrApiModeOnExhausted } from '../../../../shared/grazr-status-report'
import { grazrApiModeCaveat, grazrApiModeSkippedNote } from './grazr-api-mode-copy'

export function GrazrApiModeOnDialog({
  hostLabel,
  skippedLabels,
  busy,
  onTurnOn,
  onClose
}: {
  hostLabel: string
  skippedLabels: readonly string[]
  busy: boolean
  onTurnOn: (onExhausted: GrazrApiModeOnExhausted) => Promise<boolean>
  onClose: () => void
}): React.JSX.Element {
  const [onExhausted, setOnExhausted] = useState<GrazrApiModeOnExhausted>('subscription')

  async function turnOn(): Promise<void> {
    if (await onTurnOn(onExhausted)) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {translate('grazr.dialog.credits.apiMode.onTitle', 'Use API credits in sessions')}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.credits.apiMode.onDescription',
              "Claude Code on {{host}} gets its API key from grazr, so sessions run on the organizations' monthly credits, one organization after another. Subscription rotation is paused meanwhile.",
              { host: hostLabel }
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-2">
            <p className="text-xs font-medium">
              {translate(
                'grazr.dialog.credits.apiMode.whenUsedUp',
                'When all organizations are used up'
              )}
            </p>
            <RadioGroup
              value={onExhausted}
              onValueChange={(value) => {
                if (value === 'subscription' || value === 'stop') {
                  setOnExhausted(value)
                }
              }}
              aria-label={translate(
                'grazr.dialog.credits.apiMode.whenUsedUp',
                'When all organizations are used up'
              )}
            >
              <label className="flex items-center gap-2">
                <RadioGroupItem value="subscription" />
                {translate(
                  'grazr.dialog.credits.apiMode.returnToSubscription',
                  'Return to subscription accounts'
                )}
              </label>
              <label className="flex items-center gap-2">
                <RadioGroupItem value="stop" />
                {translate('grazr.dialog.credits.apiMode.stopAndWait', 'Stop and wait for renewal')}
              </label>
            </RadioGroup>
          </div>
          {skippedLabels.length > 0 && (
            <p className="text-xs text-status-warning-text">
              {grazrApiModeSkippedNote(skippedLabels)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{grazrApiModeCaveat()}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {translate('grazr.dialog.credits.cancel', 'Cancel')}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void turnOn()}>
            {translate('grazr.dialog.credits.apiMode.turnOn', 'Turn on')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
