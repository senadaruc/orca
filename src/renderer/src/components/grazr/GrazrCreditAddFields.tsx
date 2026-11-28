import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import { grazrAccountPlanLabel, type GrazrCreditAddAccount } from './grazr-credit-add-draft'

const NOT_LINKED = 'not-linked'
export const GRAZR_CREDIT_ADD_KEY_ID = 'grazr-credit-add-key'

export function GrazrCreditAddHint({
  children,
  error = false
}: {
  children: React.ReactNode
  error?: boolean
}): React.JSX.Element {
  return (
    <p className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
      {children}
    </p>
  )
}

function keyProblemText(problem: 'login-token' | 'admin-key' | 'invalid' | null): string | null {
  switch (problem) {
    case 'login-token':
      return translate(
        'grazr.dialog.credits.add.loginToken',
        'That is a login token, not an API key.'
      )
    case 'admin-key':
      return translate(
        'grazr.dialog.credits.add.adminKey',
        'That is an Admin API key, which can manage the whole organization. Use a plain API key.'
      )
    case 'invalid':
    case null:
      return null
  }
}

export function GrazrCreditAddAccountField({
  accounts,
  accountId,
  disabled,
  onChange
}: {
  accounts: readonly GrazrCreditAddAccount[] | null
  accountId: string | null
  disabled: boolean
  onChange: (accountId: string | null) => void
}): React.JSX.Element {
  return (
    <div className="space-y-1">
      <Label htmlFor="grazr-credit-add-account">
        {translate('grazr.dialog.credits.add.account', 'Account')}
      </Label>
      <Select
        value={accountId ?? NOT_LINKED}
        onValueChange={(value) => value && onChange(value === NOT_LINKED ? null : value)}
        disabled={disabled || accounts === null}
      >
        <SelectTrigger id="grazr-credit-add-account" size="sm" className="w-full">
          <SelectValue
            placeholder={translate('grazr.dialog.credits.add.readingAccounts', 'Reading accounts…')}
          />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NOT_LINKED}>
            {translate('grazr.dialog.credits.add.notLinked', 'Not linked')}
          </SelectItem>
          {(accounts ?? []).map((candidate) => (
            <SelectItem
              key={candidate.id}
              value={candidate.id}
              disabled={candidate.linkedTo !== null}
            >
              <span className="truncate">{candidate.name}</span>
              {grazrAccountPlanLabel(candidate) !== null && (
                <span className="text-muted-foreground">{grazrAccountPlanLabel(candidate)}</span>
              )}
              {candidate.linkedTo !== null && (
                <span className="text-muted-foreground">
                  {translate('grazr.dialog.credits.add.alreadyLinked', 'already linked')}
                </span>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <GrazrCreditAddHint>
        {translate(
          'grazr.dialog.credits.add.accountHint',
          'The subscription whose monthly API credits go to this organization.'
        )}
      </GrazrCreditAddHint>
    </div>
  )
}

// A password field with no reveal: the key is pasted once and never shown back.
export function GrazrCreditAddKeyField({
  value,
  problem,
  disabled,
  onChange,
  onOpenKeysPage
}: {
  value: string
  problem: 'login-token' | 'admin-key' | 'invalid' | null
  disabled: boolean
  onChange: (value: string) => void
  onOpenKeysPage: () => void
}): React.JSX.Element {
  const text = keyProblemText(problem)
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={GRAZR_CREDIT_ADD_KEY_ID}>
          {translate('grazr.dialog.credits.add.key', 'API key')}
        </Label>
        <Button
          type="button"
          variant="link"
          size="inline"
          className="h-auto"
          onClick={onOpenKeysPage}
        >
          {translate('grazr.dialog.credits.add.openKeysPage', "Open the Console's API keys page")}
        </Button>
      </div>
      <Input
        id={GRAZR_CREDIT_ADD_KEY_ID}
        type="password"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        aria-invalid={value.trim() !== '' && problem !== null}
        onChange={(event) => onChange(event.target.value)}
      />
      {text !== null ? (
        <GrazrCreditAddHint error>{text}</GrazrCreditAddHint>
      ) : (
        <GrazrCreditAddHint>
          {translate(
            'grazr.dialog.credits.add.keyHint',
            'Make it in the organization the credits go to.'
          )}
        </GrazrCreditAddHint>
      )}
    </div>
  )
}
