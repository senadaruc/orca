// @protected-copy: API key entry and the paid-credit attestation.
import { Loader2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { translate } from '@/i18n/i18n'
import { HostCombobox, type HostComboboxOption } from '../host-picker/HostCombobox'
import {
  grazrCreditAddProblems,
  grazrPlanGrantDefault,
  type GrazrCreditAddAccount,
  type GrazrCreditAddChange,
  type GrazrCreditAddDraft
} from './grazr-credit-add-draft'
import {
  GRAZR_CREDIT_ADD_KEY_ID,
  GrazrCreditAddAccountField,
  GrazrCreditAddHint as Hint,
  GrazrCreditAddKeyField
} from './GrazrCreditAddFields'

export type GrazrCreditAddFailure = { message: string; notes: string[] }

const ATTEST_ID = 'grazr-credit-add-attest'

// The form alone, from its draft and callbacks, so a fixture can render each state.
export function GrazrCreditAddForm({
  hosts,
  hostKey,
  onHostChange,
  accounts,
  labels,
  draft,
  onChange,
  failure,
  pending,
  onSubmit,
  onClose,
  onOpenKeysPage
}: {
  /** The pool-capable hosts; the picker shows only when there is more than one. */
  hosts: readonly HostComboboxOption[]
  hostKey: string
  onHostChange: (hostKey: string) => void
  /** Null while the host's accounts are read. */
  accounts: readonly GrazrCreditAddAccount[] | null
  labels: ReadonlySet<string>
  draft: GrazrCreditAddDraft
  onChange: (change: GrazrCreditAddChange) => void
  failure: GrazrCreditAddFailure | null
  pending: boolean
  onSubmit: () => void
  onClose: () => void
  onOpenKeysPage: () => void
}): React.JSX.Element {
  const problems = grazrCreditAddProblems(draft, labels)
  const account = accounts?.find((candidate) => candidate.id === draft.accountId) ?? null
  const team = grazrPlanGrantDefault(account?.plan ?? null).team
  const shown = (value: string, wrong: boolean): boolean => value.trim() !== '' && wrong

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        // Why: the other fields arrive filled in from the account, so the key is what is left to give.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          document.getElementById(GRAZR_CREDIT_ADD_KEY_ID)?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {translate('grazr.dialog.credits.add.title', 'Add organization')}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'grazr.dialog.credits.add.description',
              "grazr keeps the organization's API key on the host and spends its monthly API credits on headless runs."
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          // Why: the key, focused first, sits above the attestation, so Enter there asks it before adding.
          // A portalled picker's input bubbles here too but is not inside the form.
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !draft.attested &&
              event.target instanceof HTMLInputElement &&
              event.currentTarget.contains(event.target)
            ) {
              event.preventDefault()
              document.getElementById(ATTEST_ID)?.focus()
            }
          }}
          onSubmit={(event) => {
            event.preventDefault()
            if (problems.ready && !pending) {
              onSubmit()
            }
          }}
        >
          {hosts.length > 1 && (
            <div className="space-y-1">
              <Label htmlFor="grazr-credit-add-host">
                {translate('grazr.dialog.credits.add.host', 'Host')}
              </Label>
              <HostCombobox
                id="grazr-credit-add-host"
                value={hostKey}
                onChange={onHostChange}
                options={hosts}
                size="sm"
                disabled={pending}
              />
            </div>
          )}
          <GrazrCreditAddAccountField
            accounts={accounts}
            accountId={draft.accountId}
            disabled={pending}
            onChange={(value) => onChange({ field: 'account', value })}
          />
          <div className="space-y-1">
            <Label htmlFor="grazr-credit-add-label">
              {translate('grazr.dialog.credits.add.label', 'Label')}
            </Label>
            <Input
              id="grazr-credit-add-label"
              value={draft.label}
              maxLength={40}
              disabled={pending}
              aria-invalid={shown(draft.label, problems.label !== null)}
              onChange={(event) => onChange({ field: 'label', value: event.target.value })}
            />
            {problems.label === 'taken' ? (
              <Hint error>
                {translate(
                  'grazr.dialog.credits.add.labelTaken',
                  'Another organization on this host has this label.'
                )}
              </Hint>
            ) : (
              <Hint>
                {translate(
                  'grazr.dialog.credits.add.labelHint',
                  'Letters, digits, - and _, up to 40, not starting with -.'
                )}
              </Hint>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="grazr-credit-add-grant">
                {translate('grazr.dialog.credits.add.grant', 'Monthly credit (USD)')}
              </Label>
              <Input
                id="grazr-credit-add-grant"
                inputMode="decimal"
                value={draft.grant}
                disabled={pending}
                aria-invalid={shown(draft.grant, problems.grant)}
                onChange={(event) => onChange({ field: 'grant', value: event.target.value })}
              />
              {team && (
                <Hint>
                  {translate(
                    'grazr.dialog.credits.add.teamGrant',
                    'The pooled amount shown on the billing page, up to 500.'
                  )}
                </Hint>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="grazr-credit-add-day">
                {translate('grazr.dialog.credits.add.renewsDay', 'Renewal day (1–31)')}
              </Label>
              <Input
                id="grazr-credit-add-day"
                inputMode="numeric"
                value={draft.renewsDay}
                disabled={pending}
                aria-invalid={shown(draft.renewsDay, problems.renewsDay)}
                onChange={(event) => onChange({ field: 'renewsDay', value: event.target.value })}
              />
              <Hint>
                {translate(
                  'grazr.dialog.credits.add.renewsDayHint',
                  "The day shown as Next credit on the plan's billing page."
                )}
              </Hint>
            </div>
          </div>
          <GrazrCreditAddKeyField
            value={draft.key}
            problem={problems.key}
            disabled={pending}
            onChange={(value) => onChange({ field: 'key', value })}
            onOpenKeysPage={onOpenKeysPage}
          />
          <div className="flex items-start gap-2">
            <Checkbox
              id={ATTEST_ID}
              className="mt-0.5"
              checked={draft.attested}
              disabled={pending}
              onCheckedChange={(checked) =>
                onChange({ field: 'attested', value: checked === true })
              }
            />
            <div className="space-y-0.5">
              <label htmlFor={ATTEST_ID} className="block text-sm">
                {translate(
                  'grazr.dialog.credits.add.attest',
                  'This organization has no purchased credits and auto-reload is off'
                )}
              </label>
              <Hint>
                {translate(
                  'grazr.dialog.credits.add.attestHint',
                  'Otherwise runs continue on paid credits once the monthly credits are used.'
                )}
              </Hint>
            </div>
          </div>
          {failure !== null && (
            <div role="alert" className="space-y-1">
              <Hint error>{failure.message}</Hint>
              {failure.notes.map((note) => (
                <Hint key={note} error>
                  {note}
                </Hint>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {translate('grazr.dialog.credits.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!problems.ready || pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {translate('grazr.dialog.credits.add.submit', 'Add organization')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
