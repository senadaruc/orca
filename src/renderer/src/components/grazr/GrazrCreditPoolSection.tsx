import { useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import { GRAZR_DIALOG_POLL_MS } from './grazr-dialog-poll'
import { GRAZR_CONSOLE_BILLING_URL } from './grazr-credit-format'
import { openGrazrEnrolTerminal } from './grazr-enrol-terminal'
import { GrazrCreditEditDialog } from './GrazrCreditEditDialog'
import { GrazrCreditPoolPanel, GRAZR_RUN_COMMAND } from './GrazrCreditPoolPanel'
import { GrazrCreditRemainingDialog } from './GrazrCreditRemainingDialog'
import { GrazrCreditRemoveDialog } from './GrazrCreditRemoveDialog'
import { GrazrCreditSendKeysDialog } from './GrazrCreditSendKeysDialog'
import { useGrazrCreditPool } from './use-grazr-credit-pool'

type OpenDialog = { kind: 'remaining' | 'edit' | 'send' | 'remove'; organizationKey: string }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function openBilling(): void {
  window.api.shell
    .openUrl(GRAZR_CONSOLE_BILLING_URL)
    .catch((error) => toast.error(messageOf(error)))
}

// The dialog's API credits section: reads the pool, and opens a terminal for `org add` so the API
// key is typed there and never passes through the renderer.
export function GrazrCreditPoolSection({
  host,
  worktreeId,
  onClose
}: {
  host: GrazrHostRef
  worktreeId: string | null
  onClose: () => void
}): React.JSX.Element {
  const pool = useGrazrCreditPool(GRAZR_DIALOG_POLL_MS)
  const [open, setOpen] = useState<OpenDialog | null>(null)
  const organization =
    open === null
      ? null
      : (pool.view?.organizations.find((o) => o.key === open.organizationKey) ?? null)
  const show = (kind: OpenDialog['kind']) => (target: GrazrPoolOrganizationView) =>
    setOpen({ kind, organizationKey: target.key })

  async function addOrganization(): Promise<void> {
    if (worktreeId === null) {
      return
    }
    try {
      const enrol = await window.api.grazr.enrolCommand(host, 'organization')
      if ('error' in enrol) {
        toast.error(enrol.error)
        return
      }
      const opened = openGrazrEnrolTerminal({
        worktreeId,
        command: enrol.command,
        label: translate('grazr.dialog.credits.organizationTabLabel', 'API credits')
      })
      if (opened === null) {
        toast.error(
          translate(
            'grazr.dialog.credits.terminalFailed',
            'Could not open a terminal for the organization.'
          )
        )
        return
      }
      toast.message(
        translate(
          'grazr.dialog.credits.finishOrganization',
          'Type the API key in the terminal, then reopen Claude Accounts'
        )
      )
      onClose()
    } catch (error) {
      toast.error(messageOf(error))
    }
  }

  async function markNotEmpty(target: GrazrPoolOrganizationView): Promise<void> {
    await pool.applySettings(
      target.hosts
        .filter((held) => held.state === 'empty')
        .map((held) => ({
          scope: 'host' as const,
          host: held.host,
          label: held.label,
          field: 'empty' as const,
          value: 'off'
        }))
    )
  }

  return (
    <>
      <GrazrCreditPoolPanel
        view={pool.view}
        loading={pool.loading}
        loadError={pool.loadError}
        busy={pool.busy}
        addDisabledReason={
          worktreeId === null
            ? translate('grazr.dialog.openWorkspaceFirst', 'Open a workspace on this server first')
            : null
        }
        actions={{
          onAddOrganization: () => void addOrganization(),
          onInstallCli: (target) => void pool.installCli(target),
          onCopyCommand: () =>
            void window.api.ui
              .writeClipboardText(GRAZR_RUN_COMMAND)
              .then(() => toast.success(translate('grazr.dialog.credits.copied', 'Copied')))
              .catch((error) => toast.error(messageOf(error))),
          onRetry: () => void pool.refresh(),
          onSetRemaining: show('remaining'),
          onEdit: show('edit'),
          onSendKeys: show('send'),
          onMarkNotEmpty: (target) => void markNotEmpty(target),
          onRemove: show('remove'),
          onOpenBilling: openBilling
        }}
      />
      {open !== null && organization !== null && pool.view !== null && (
        <>
          {open.kind === 'remaining' && (
            <GrazrCreditRemainingDialog
              organization={organization}
              busy={pool.busy}
              onClose={() => setOpen(null)}
              onSubmit={(value) =>
                pool.applySettings([
                  { scope: 'all', organizationKey: organization.key, field: 'remaining', value }
                ])
              }
            />
          )}
          {open.kind === 'edit' && (
            <GrazrCreditEditDialog
              organization={organization}
              busy={pool.busy}
              onClose={() => setOpen(null)}
              onSave={pool.applySettings}
            />
          )}
          {open.kind === 'send' && (
            <GrazrCreditSendKeysDialog
              organization={organization}
              hosts={pool.view.hosts}
              busy={pool.busy}
              onClose={() => setOpen(null)}
              onSend={pool.sendKeys}
            />
          )}
          {open.kind === 'remove' && (
            <GrazrCreditRemoveDialog
              organization={organization}
              busy={pool.busy}
              onClose={() => setOpen(null)}
              onRemove={pool.removeOrganization}
            />
          )}
        </>
      )}
    </>
  )
}
