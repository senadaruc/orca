import { Check, MoreHorizontal, Minus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type {
  GrazrPoolHostView,
  GrazrPoolOrganizationHost,
  GrazrPoolOrganizationView
} from '../../../../shared/grazr-pool-view'
import {
  grazrApiModeAttestAction,
  grazrApiModeLeftOut,
  grazrApiModeRevokeAction
} from './grazr-api-mode-copy'
import {
  creditPercentLeft,
  formatCreditAge,
  formatCreditDay,
  formatCreditUsd
} from './grazr-credit-format'
import {
  grazrCreditStateBadgeVariant,
  grazrCreditStateLabel,
  grazrCreditStateTone
} from './grazr-credit-state-copy'

export type GrazrCreditRowActions = {
  onSetRemaining: (organization: GrazrPoolOrganizationView) => void
  onEdit: (organization: GrazrPoolOrganizationView) => void
  onSendKeys: (organization: GrazrPoolOrganizationView) => void
  onMarkNotEmpty: (organization: GrazrPoolOrganizationView) => void
  onRemove: (organization: GrazrPoolOrganizationView) => void
  onOpenBilling: () => void
  onUseOrganization: (member: GrazrPoolOrganizationHost) => void
  onAttest: (member: GrazrPoolOrganizationHost) => void
  onRevokeAttest: (member: GrazrPoolOrganizationHost) => void
}

/** The organization as the dialog's host has it, on an engine with API mode. */
export type GrazrCreditApiRow = {
  member: GrazrPoolOrganizationHost
  apiModeOn: boolean
  isNext: boolean
  /** API mode on that host may put sessions on it now. */
  usable: boolean
  /** Unattested, so API mode on that host passes it over. */
  leftOut: boolean
}

function ApiMenuItems({
  api,
  disabled,
  actions
}: {
  api: GrazrCreditApiRow
  disabled: boolean
  actions: GrazrCreditRowActions
}): React.JSX.Element {
  return (
    <>
      {api.apiModeOn && (
        <DropdownMenuItem
          disabled={disabled || !api.usable || api.member.active}
          onSelect={() => actions.onUseOrganization(api.member)}
        >
          {translate('grazr.dialog.credits.apiMode.useThis', 'Use this organization')}
        </DropdownMenuItem>
      )}
      {api.member.attested ? (
        <DropdownMenuItem disabled={disabled} onSelect={() => actions.onRevokeAttest(api.member)}>
          {grazrApiModeRevokeAction()}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem disabled={disabled} onSelect={() => actions.onAttest(api.member)}>
          {grazrApiModeAttestAction()}
        </DropdownMenuItem>
      )}
    </>
  )
}

export function GrazrCreditOrganizationRow({
  organization,
  keyHosts,
  canSendKeys,
  api,
  linked,
  actionsDisabled,
  actions
}: {
  organization: GrazrPoolOrganizationView
  /** The hosts that can hold a key, to show which of them has this organization's. */
  keyHosts: readonly GrazrPoolHostView[]
  canSendKeys: boolean
  api: GrazrCreditApiRow | null
  /** Shown under its account's sign-in, as a muted card that needs no account name. */
  linked: boolean
  actionsDisabled: boolean
  actions: GrazrCreditRowActions
}): React.JSX.Element {
  const tone = grazrCreditStateTone(organization.state)
  const renews = formatCreditDay(organization.renewsAt)
  // Why: without a usable key or with the organization off, the figure says nothing about credit left.
  const hasCredit = ['ready', 'low', 'empty', 'overdrawn'].includes(organization.state)
  const percent = creditPercentLeft(organization.remainingUsd, organization.grantUsd)
  const figure = translate('grazr.dialog.credits.leftOfGrant', '~{{remaining}} of {{grant}}', {
    remaining: formatCreditUsd(organization.remainingUsd),
    grant: formatCreditUsd(organization.grantUsd)
  })
  return (
    <div
      className={cn(
        'space-y-2 text-sm',
        linked ? 'rounded-lg border border-border bg-muted/40 px-3 py-2.5' : 'px-3 py-2'
      )}
    >
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className={cn('truncate', linked ? 'font-semibold' : 'font-medium')}>
            {linked
              ? translate('grazr.dialog.credits.apiCardTitle', '{{label}} · API', {
                  label: organization.label
                })
              : organization.label}
          </span>
          {!linked && organization.accountName && (
            <span className="truncate text-xs text-muted-foreground">
              {organization.accountName}
            </span>
          )}
        </div>
        {api?.member.active && (
          <Badge variant="outline">
            {translate('grazr.dialog.credits.apiMode.activeMarker', 'Active')}
          </Badge>
        )}
        {api?.apiModeOn && api.isNext && (
          <Badge variant="secondary">
            {translate('grazr.dialog.credits.apiMode.nextMarker', 'Next')}
          </Badge>
        )}
        <Badge variant={grazrCreditStateBadgeVariant(organization.state)}>
          {grazrCreditStateLabel(organization)}
        </Badge>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={translate(
                'grazr.dialog.credits.organizationActions',
                'Organization actions'
              )}
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={actionsDisabled}
              onSelect={() => actions.onSetRemaining(organization)}
            >
              {translate('grazr.dialog.credits.setRemaining', 'Set remaining…')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={actionsDisabled}
              onSelect={() => actions.onEdit(organization)}
            >
              {translate('grazr.dialog.credits.editAction', 'Edit…')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={actionsDisabled || !canSendKeys}
              onSelect={() => actions.onSendKeys(organization)}
            >
              {translate('grazr.dialog.credits.sendKeys', 'Send key to hosts…')}
            </DropdownMenuItem>
            {organization.state === 'empty' && (
              <DropdownMenuItem
                disabled={actionsDisabled}
                onSelect={() => actions.onMarkNotEmpty(organization)}
              >
                {translate('grazr.dialog.credits.markNotEmpty', 'Mark as not empty')}
              </DropdownMenuItem>
            )}
            {api !== null && (
              <ApiMenuItems api={api} disabled={actionsDisabled} actions={actions} />
            )}
            <DropdownMenuItem onSelect={actions.onOpenBilling}>
              {translate('grazr.dialog.credits.openBilling', 'Open Console billing')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={actionsDisabled}
              onSelect={() => actions.onRemove(organization)}
            >
              {translate('grazr.dialog.credits.removeAction', 'Remove…')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="space-y-1">
        <div className="flex items-baseline justify-between gap-3 text-xs">
          <span className="tabular-nums">{figure}</span>
          {renews !== null && (
            <span className="text-muted-foreground">
              {translate('grazr.dialog.credits.renews', 'renews {{date}}', { date: renews })}
            </span>
          )}
        </div>
        <Progress
          value={hasCredit ? percent : 0}
          tone={tone}
          className="h-1.5"
          aria-label={figure}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        {keyHosts.map((host) => {
          const present = organization.hosts.some(
            (held) => held.hostKey === host.hostKey && held.keyPresent
          )
          return (
            <span
              key={host.hostKey}
              className={cn('inline-flex items-center gap-1', present && 'text-foreground')}
            >
              {present ? (
                <Check className="size-3" aria-hidden="true" />
              ) : (
                <Minus className="size-3" aria-hidden="true" />
              )}
              {host.hostLabel}
              <span className="sr-only">
                {present
                  ? translate('grazr.dialog.credits.keyPresent', 'key present')
                  : translate('grazr.dialog.credits.keyMissing', 'key missing')}
              </span>
            </span>
          )
        })}
        {organization.unknownRuns > 0 && (
          <span>
            {translate('grazr.dialog.credits.unknownRuns', 'unknown-cost runs: {{runs}}', {
              runs: organization.unknownRuns
            })}
          </span>
        )}
        <span>
          {organization.reconciledAgeMs === null
            ? translate('grazr.dialog.credits.neverChecked', 'never checked against the Console')
            : translate('grazr.dialog.credits.checked', 'checked {{when}}', {
                when: formatCreditAge(organization.reconciledAgeMs)
              })}
        </span>
        {api?.leftOut && <span className="text-status-warning-text">{grazrApiModeLeftOut()}</span>}
        {organization.figuresDiffer && (
          <span className="text-status-warning-text">
            {translate('grazr.dialog.credits.figuresDiffer', 'figures differ between hosts')}
          </span>
        )}
      </div>
    </div>
  )
}
