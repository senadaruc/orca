import { MoreHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import type {
  GrazrAccountCard,
  GrazrAccountGroup,
  GrazrAccountRefusal
} from './grazr-account-groups'
import type { GrazrLimitResetKind } from './grazr-limit-reset-command'
import { ACCOUNT_OK_CLASS, accountHueVarClass } from './grazr-ring-colors'
import { GrazrWindowBars } from './GrazrWindowBars'

export type GrazrAccountListActions = {
  onSwap: (name: string) => void
  /** Opens the login terminal: re-authenticates a blocked account or signs in another organization. */
  onLogin: () => void
  // swapTo names a parked account to swap to first; null means the active account.
  onUseReset: (kind: GrazrLimitResetKind, swapTo: string | null) => void
  /** Takes an account out of the rotation, keeping its login, or puts it back. */
  onSetDisabled: (name: string, disabled: boolean) => void
  /** Asks to confirm deleting an account. */
  onDelete: (name: string) => void
}

// Why: the tint and border mix the card's hue over the muted surface, as the plugin's cards do.
const TINTED_CARD =
  'border-[color:color-mix(in_srgb,var(--grazr-hue)_35%,var(--border))] bg-[image:linear-gradient(135deg,color-mix(in_srgb,var(--grazr-hue)_22%,transparent),color-mix(in_srgb,var(--grazr-hue)_5%,transparent))]'

// A button that needs a terminal in this host's workspace; without one it says so.
function TerminalButton({
  label,
  disabled,
  terminalAvailable,
  onClick
}: {
  label: string
  disabled: boolean
  terminalAvailable: boolean
  onClick: () => void
}): React.JSX.Element {
  const button = (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={disabled || !terminalAvailable}
      onClick={onClick}
    >
      {label}
    </Button>
  )
  if (terminalAvailable) {
    return button
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>{button}</span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {translate('grazr.dialog.openWorkspaceFirst', 'Open a workspace on this server first')}
      </TooltipContent>
    </Tooltip>
  )
}

function CardBadges({ card }: { card: GrazrAccountCard }): React.JSX.Element {
  // Why: the row's label says when a spent account refills and that an unread one has no reading yet.
  const statusLabel = ['spent', 'unread', 'not-enrolled'].includes(card.status) ? card.label : null
  return (
    <>
      {card.isActive && (
        <Badge variant="success">{translate('grazr.dialog.activeAccount', 'Active')}</Badge>
      )}
      {card.isNext && (
        <Badge variant="outline">{translate('grazr.dialog.nextAccount', 'Next')}</Badge>
      )}
      {card.disabled && (
        <Badge variant="secondary">{translate('grazr.dialog.disabledAccount', 'Disabled')}</Badge>
      )}
      {card.blocked !== null && (
        <Badge variant="destructive">
          {translate('grazr.dialog.blockedReason', 'Blocked: {{reason}}', {
            reason: card.blocked
          })}
        </Badge>
      )}
      {statusLabel && <Badge variant="outline">{statusLabel}</Badge>}
      {card.unusedReset === true && (
        <Badge variant="secondary">
          {translate('grazr.dialog.resetAvailable', 'Reset available')}
        </Badge>
      )}
    </>
  )
}

function refusalText(refusal: GrazrAccountRefusal): string {
  return refusal === 'active'
    ? translate('grazr.dialog.refusal.active', 'Switch to another account to delete this one.')
    : translate(
        'grazr.dialog.refusal.lastInRotation',
        'The only account in the rotation. Enable another one first.'
      )
}

function CardMenu({
  card,
  canSwap,
  disabled,
  terminalAvailable,
  actions
}: {
  card: GrazrAccountCard
  canSwap: boolean
  disabled: boolean
  terminalAvailable: boolean
  actions: GrazrAccountListActions
}): React.JSX.Element | null {
  if (card.missing) {
    return null
  }
  // Why: Claude Code uses a reset for the login it runs on, so a parked account's reset swaps to it first.
  const resetFor =
    card.unusedReset !== true ? undefined : card.isActive ? null : canSwap ? card.name : undefined
  const resetDisabled = disabled || !terminalAvailable
  const refusals = [...new Set([card.disableRefusal, card.deleteRefusal])].filter(
    (refusal): refusal is GrazrAccountRefusal => refusal !== null
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={translate('grazr.dialog.accountActions', 'Account actions')}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-64">
        {resetFor === null && (
          <DropdownMenuItem
            disabled={resetDisabled}
            onSelect={() => actions.onUseReset('full', null)}
          >
            {translate('grazr.dialog.useFullReset', 'Use full reset…')}
          </DropdownMenuItem>
        )}
        {typeof resetFor === 'string' && (
          <>
            <DropdownMenuItem
              disabled={resetDisabled}
              onSelect={() => actions.onUseReset('fable', resetFor)}
            >
              {translate('grazr.dialog.swapUseModelReset', 'Switch and use Fable reset…')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={resetDisabled}
              onSelect={() => actions.onUseReset('full', resetFor)}
            >
              {translate('grazr.dialog.swapUseFullReset', 'Switch and use full reset…')}
            </DropdownMenuItem>
          </>
        )}
        {resetFor !== undefined && <DropdownMenuSeparator />}
        {card.disabled ? (
          <DropdownMenuItem
            disabled={disabled}
            onSelect={() => actions.onSetDisabled(card.name, false)}
          >
            {translate('grazr.dialog.enableAccount', 'Enable')}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            disabled={disabled || card.disableRefusal !== null}
            onSelect={() => actions.onSetDisabled(card.name, true)}
          >
            {translate('grazr.dialog.disableAccount', 'Disable')}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={disabled || card.deleteRefusal !== null}
          onSelect={() => actions.onDelete(card.name)}
        >
          {translate('grazr.dialog.deleteAccount', 'Delete…')}
        </DropdownMenuItem>
        {refusals.map((refusal) => (
          <DropdownMenuLabel key={refusal}>{refusalText(refusal)}</DropdownMenuLabel>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AccountCard({
  card,
  disabled,
  terminalAvailable,
  actions
}: {
  card: GrazrAccountCard
  disabled: boolean
  terminalAvailable: boolean
  actions: GrazrAccountListActions
}): React.JSX.Element {
  const canSwap = card.parked && !card.isActive && card.blocked === null && !card.disabled
  // Why: a disabled account loses its hue and its figures dim, so it reads as out of the rotation.
  const hued = !card.missing && !card.disabled
  return (
    <article
      className={cn(
        'space-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5',
        hued && [TINTED_CARD, accountHueVarClass(card.index)],
        card.isActive && 'border-status-success'
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span
          className={cn(
            'min-w-0 text-sm font-semibold [overflow-wrap:anywhere]',
            card.isActive && ACCOUNT_OK_CLASS,
            card.disabled && 'text-muted-foreground'
          )}
          title={card.title === card.name ? undefined : card.name}
        >
          {card.title}
        </span>
        <CardBadges card={card} />
        <span className="flex-1" />
        <div className="flex flex-wrap items-center gap-1.5">
          {canSwap && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled}
              onClick={() => actions.onSwap(card.name)}
            >
              {translate('grazr.dialog.switchAccount', 'Switch')}
            </Button>
          )}
          {card.blocked !== null && (
            <TerminalButton
              label={translate('grazr.dialog.reauthenticate', 'Re-authenticate…')}
              disabled={disabled}
              terminalAvailable={terminalAvailable}
              onClick={actions.onLogin}
            />
          )}
          {card.isActive && card.unusedReset === true && (
            <TerminalButton
              label={translate('grazr.dialog.useFableReset', 'Fable reset…')}
              disabled={disabled}
              terminalAvailable={terminalAvailable}
              onClick={() => actions.onUseReset('fable', null)}
            />
          )}
          <CardMenu
            card={card}
            canSwap={canSwap}
            disabled={disabled}
            terminalAvailable={terminalAvailable}
            actions={actions}
          />
        </div>
      </div>
      {card.windows.length > 0 && (
        <div className={cn(card.disabled && 'opacity-50')}>
          <GrazrWindowBars windows={card.windows} />
        </div>
      )}
      {card.readingFrom && (
        <p className="text-xs text-muted-foreground">
          {translate('grazr.dialog.readingFrom', 'Reading from {{when}}', {
            when: card.readingFrom
          })}
        </p>
      )}
    </article>
  )
}

// One box per sign-in e-mail: its plans as cards, then the API organizations linked to them.
export function GrazrAccountList({
  groups,
  actionsDisabled,
  terminalAvailable,
  actions,
  renderOrganization
}: {
  groups: readonly GrazrAccountGroup[]
  actionsDisabled: boolean
  terminalAvailable: boolean
  actions: GrazrAccountListActions
  renderOrganization: (organization: GrazrPoolOrganizationView) => React.ReactNode
}): React.JSX.Element {
  return (
    <div className="space-y-2">
      {groups.map((group) => (
        <section
          key={group.key}
          aria-label={group.label}
          className="space-y-2 rounded-lg border border-border p-2"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
            <h3 className="min-w-0 text-xs font-semibold [overflow-wrap:anywhere] text-muted-foreground">
              {group.label}
            </h3>
            <span className="flex-1" />
            {group.email !== null && (
              <TerminalButton
                label={translate(
                  'grazr.dialog.signInOrganization',
                  'Sign in another organization…'
                )}
                disabled={actionsDisabled}
                terminalAvailable={terminalAvailable}
                onClick={actions.onLogin}
              />
            )}
          </div>
          {group.cards.map((card) => (
            <AccountCard
              key={card.name}
              card={card}
              disabled={actionsDisabled}
              terminalAvailable={terminalAvailable}
              actions={actions}
            />
          ))}
          {group.organizations.map((organization) => (
            <div key={organization.key}>{renderOrganization(organization)}</div>
          ))}
        </section>
      ))}
    </div>
  )
}
