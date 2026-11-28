import { ChevronDown, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import {
  isGrazrPoolHost,
  type GrazrPoolHostView,
  type GrazrPoolOrganizationView,
  type GrazrPoolView
} from '../../../../shared/grazr-pool-view'
import { formatCreditUsd } from './grazr-credit-format'
import { GrazrApiModeControls, type GrazrApiModeActions } from './GrazrApiModeControls'
import { grazrCreditKeyTargets } from './GrazrCreditSendKeysDialog'
import {
  GrazrCreditOrganizationRow,
  type GrazrCreditApiRow,
  type GrazrCreditRowActions
} from './GrazrCreditOrganizationRow'

export const GRAZR_RUN_COMMAND = 'grazr run -- claude -p "…"'

export type GrazrCreditPanelActions = GrazrCreditRowActions &
  GrazrApiModeActions & {
    onAddOrganization: () => void
    onInstallCli: (host: GrazrHostRef) => void
    onCopyCommand: () => void
    onRetry: () => void
  }

function CreditSkeleton(): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      className="h-[88px] animate-pulse rounded-md border border-border bg-muted/40 motion-reduce:animate-none"
    />
  )
}

function uncertaintyNote(view: GrazrPoolView): string | null {
  if (!view.totals.uncertain) {
    return null
  }
  const unreadable = view.hosts.some((h) => h.status === 'too-old' || h.status === 'unreachable')
  return unreadable
    ? translate('grazr.dialog.credits.hostNotRead', 'a host could not be read')
    : translate('grazr.dialog.credits.unknownCost', 'some runs have unknown cost')
}

// Only an engine with API mode, holding the organization, has markers and actions for it.
function apiRowOf(
  organization: GrazrPoolOrganizationView,
  apiHost: GrazrPoolHostView | null
): GrazrCreditApiRow | null {
  const apiMode = apiHost?.apiMode ?? null
  const member = organization.hosts.find((held) => held.hostKey === apiHost?.hostKey)
  if (apiMode === null || member === undefined) {
    return null
  }
  const leftOut = !member.attested && !apiMode.allow_unattested
  return {
    member,
    apiModeOn: apiMode.enabled,
    isNext: apiMode.next?.id === member.id,
    usable: member.state === 'ready' && !leftOut,
    leftOut
  }
}

const keyHostsOf = (view: GrazrPoolView): GrazrPoolHostView[] =>
  view.hosts.filter((h) => h.status === 'pool' || h.status === 'empty')

// One organization with the markers and actions the dialog's host gives it, in the list or under its account.
export function GrazrCreditOrganizationEntry({
  view,
  apiHost,
  organization,
  linked,
  busy,
  actions
}: {
  view: GrazrPoolView
  apiHost: GrazrHostRef
  organization: GrazrPoolOrganizationView
  linked: boolean
  busy: boolean
  actions: GrazrCreditRowActions
}): React.JSX.Element {
  const apiHostView = view.hosts.find((h) => isGrazrPoolHost(h, apiHost)) ?? null
  return (
    <GrazrCreditOrganizationRow
      organization={organization}
      keyHosts={keyHostsOf(view)}
      canSendKeys={
        organization.hosts.some((h) => h.keyPresent) &&
        grazrCreditKeyTargets(organization, view.hosts).length > 0
      }
      api={apiRowOf(organization, apiHostView)}
      linked={linked}
      actionsDisabled={busy}
      actions={actions}
    />
  )
}

function HostNotes({ hosts }: { hosts: readonly GrazrPoolHostView[] }): React.JSX.Element | null {
  const lines = hosts.flatMap((host) => {
    const out: { key: string; text: string; warning: boolean }[] = []
    if (host.status === 'too-old') {
      out.push({
        key: `${host.hostKey}:old`,
        warning: false,
        text: translate('grazr.dialog.credits.engineTooOld', '{{host}}: engine update needed', {
          host: host.hostLabel
        })
      })
    } else if (host.status === 'unreachable') {
      out.push({
        key: `${host.hostKey}:down`,
        warning: false,
        text: translate('grazr.dialog.credits.hostUnreachable', '{{host}}: unreachable', {
          host: host.hostLabel
        })
      })
    }
    if (host.mergeProblem) {
      out.push({
        key: `${host.hostKey}:merge`,
        warning: true,
        text: translate('grazr.dialog.credits.mergeProblem', '{{host}}: {{problem}}', {
          host: host.hostLabel,
          problem: host.mergeProblem
        })
      })
    }
    return out
  })
  if (lines.length === 0) {
    return null
  }
  return (
    <ul className="space-y-0.5">
      {lines.map((line) => (
        <li
          key={line.key}
          className={
            line.warning ? 'text-xs text-status-warning-text' : 'text-xs text-muted-foreground'
          }
        >
          {line.text}
        </li>
      ))}
    </ul>
  )
}

// One control however many hosts lack the command, so the run hint keeps its width.
function CliInstallControl({
  hosts,
  busy,
  onInstall
}: {
  hosts: readonly GrazrPoolHostView[]
  busy: boolean
  onInstall: (host: GrazrHostRef) => void
}): React.JSX.Element | null {
  const [only] = hosts
  if (only === undefined) {
    return null
  }
  if (hosts.length === 1) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => onInstall(only.host)}
      >
        {translate('grazr.dialog.credits.installCli', 'Install the grazr command')}
      </Button>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={busy}>
          {translate('grazr.dialog.credits.installCli', 'Install the grazr command')}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {hosts.map((host) => (
          <DropdownMenuItem key={host.hostKey} onSelect={() => onInstall(host.host)}>
            {translate('grazr.dialog.credits.installCliHost', 'On {{host}}', {
              host: host.hostLabel
            })}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// The credit pool as the dialog shows it: a pure view of the pool and its callbacks, so a fixture can render it.
export function GrazrCreditPoolPanel({
  view,
  apiHost,
  linkedKeys,
  loading,
  loadError,
  busy,
  actions
}: {
  view: GrazrPoolView | null
  /** The dialog's host, whose API mode the section shows. */
  apiHost: GrazrHostRef
  /** Organizations the account list shows under their accounts, so the list leaves them out. */
  linkedKeys: ReadonlySet<string>
  loading: boolean
  loadError: string | null
  busy: boolean
  actions: GrazrCreditPanelActions
}): React.JSX.Element {
  const cliMissing = (view ? keyHostsOf(view) : []).filter((host) => !host.cliInstalled)
  const unlinked = view?.organizations.filter((o) => !linkedKeys.has(o.key)) ?? []
  const note = view ? uncertaintyNote(view) : null
  const hasOrganizations = (view?.organizations.length ?? 0) > 0
  const apiHostView = view?.hosts.find((h) => isGrazrPoolHost(h, apiHost)) ?? null
  const showApiMode =
    hasOrganizations && (apiHostView?.status === 'pool' || apiHostView?.status === 'too-old')

  return (
    <section
      className="space-y-2"
      aria-label={translate('grazr.dialog.credits.title', 'API credits')}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-medium">
            {translate('grazr.dialog.credits.title', 'API credits')}
          </h3>
          {view && hasOrganizations && (
            <p className="text-xs text-muted-foreground">
              <span className="text-foreground">
                {translate('grazr.dialog.credits.total', '~{{remaining}} of {{grant}} left', {
                  remaining: formatCreditUsd(view.totals.remainingUsd),
                  grant: formatCreditUsd(view.totals.grantUsd)
                })}
              </span>
              {note !== null && ` · ${note}`}
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={actions.onAddOrganization}
        >
          {translate('grazr.dialog.credits.addOrganization', 'Add organization…')}
        </Button>
      </div>

      {view === null && loading && <CreditSkeleton />}
      {view === null && !loading && loadError !== null && (
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="min-w-0 text-destructive">{loadError}</span>
          <Button type="button" variant="ghost" size="sm" onClick={actions.onRetry}>
            {translate('grazr.dialog.retry', 'Retry')}
          </Button>
        </div>
      )}

      {view && !hasOrganizations && (
        <p className="text-xs text-muted-foreground">
          {translate(
            'grazr.dialog.credits.empty',
            "Claude Max and Ultra plans include monthly API credits that go to one linked Console organization per plan, and they pay only for headless runs (claude -p, the Agent SDK) made with that organization's API key. Add an organization and grazr keeps its key, estimates what is left, and runs headless jobs on the pool with grazr run."
          )}
        </p>
      )}

      {view && apiHostView && showApiMode && (
        <GrazrApiModeControls
          apiMode={apiHostView.apiMode}
          hostLabel={view.hosts.length > 1 ? apiHostView.hostLabel : null}
          busy={busy}
          actions={actions}
        />
      )}

      {view && hasOrganizations && (
        <>
          {unlinked.length > 0 && (
            <ul className="divide-y divide-border rounded-md border border-border">
              {unlinked.map((organization) => (
                <li key={organization.key}>
                  <GrazrCreditOrganizationEntry
                    view={view}
                    apiHost={apiHost}
                    organization={organization}
                    linked={false}
                    busy={busy}
                    actions={actions}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
              {GRAZR_RUN_COMMAND}
            </code>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={translate('grazr.dialog.credits.copyCommand', 'Copy command')}
                  onClick={actions.onCopyCommand}
                >
                  <Copy aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {translate('grazr.dialog.credits.copyCommand', 'Copy command')}
              </TooltipContent>
            </Tooltip>
            <CliInstallControl hosts={cliMissing} busy={busy} onInstall={actions.onInstallCli} />
          </div>
          {apiHostView?.apiMode?.enabled !== true && (
            <p className="text-xs text-muted-foreground">
              {showApiMode && apiHostView?.apiMode
                ? translate(
                    'grazr.dialog.credits.headlessUntilApiMode',
                    'Headless runs use these credits. Interactive sessions stay on your subscription until you turn on the switch above.'
                  )
                : translate(
                    'grazr.dialog.credits.headlessOnly',
                    'Only headless runs use these credits. Interactive sessions stay on your subscription.'
                  )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {translate(
              'grazr.dialog.credits.neverPay',
              'Credits stop when used up as long as the organization has no purchased credits and auto-reload is off.'
            )}{' '}
            <Button type="button" variant="link" size="inline" onClick={actions.onOpenBilling}>
              {translate('grazr.dialog.credits.checkBilling', 'Check on the Console')}
            </Button>
          </p>
        </>
      )}

      {view && <HostNotes hosts={view.hosts} />}
    </section>
  )
}
