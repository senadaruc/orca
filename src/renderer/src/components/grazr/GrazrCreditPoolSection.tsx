import { useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import {
  isGrazrPoolHost,
  type GrazrPoolOrganizationHost,
  type GrazrPoolOrganizationView
} from '../../../../shared/grazr-pool-view'
import type { GrazrStatusReport } from '../../../../shared/grazr-status-report'
import { GRAZR_DIALOG_POLL_MS } from './grazr-dialog-poll'
import { GRAZR_CONSOLE_BILLING_URL } from './grazr-credit-format'
import { GrazrApiModeAttestDialog } from './GrazrApiModeAttestDialog'
import { GrazrApiModeOnDialog } from './GrazrApiModeOnDialog'
import { GrazrCreditAddDialog } from './GrazrCreditAddDialog'
import { GrazrCreditEditDialog } from './GrazrCreditEditDialog'
import { GrazrCreditPoolPanel, GRAZR_RUN_COMMAND } from './GrazrCreditPoolPanel'
import { GrazrCreditRemainingDialog } from './GrazrCreditRemainingDialog'
import { GrazrCreditRemoveDialog } from './GrazrCreditRemoveDialog'
import { GrazrCreditSendKeysDialog } from './GrazrCreditSendKeysDialog'
import { useGrazrCreditPool } from './use-grazr-credit-pool'

type OpenDialog = { kind: 'remaining' | 'edit' | 'send' | 'remove'; organizationKey: string }
type ApiDialog = { kind: 'on' } | { kind: 'attest'; member: GrazrPoolOrganizationHost }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function openBilling(): void {
  window.api.shell
    .openUrl(GRAZR_CONSOLE_BILLING_URL)
    .catch((error) => toast.error(messageOf(error)))
}

// The dialog's API credits section: reads the pool and opens its dialogs, adding an organization among them.
export function GrazrCreditPoolSection({
  host,
  hostLabel,
  report
}: {
  host: GrazrHostRef
  hostLabel: string
  report: GrazrStatusReport | null
}): React.JSX.Element {
  const pool = useGrazrCreditPool(GRAZR_DIALOG_POLL_MS)
  const [open, setOpen] = useState<OpenDialog | null>(null)
  const [adding, setAdding] = useState(false)
  const [apiDialog, setApiDialog] = useState<ApiDialog | null>(null)
  const apiHost = pool.view?.hosts.find((h) => isGrazrPoolHost(h, host)) ?? null
  const apiTarget = apiHost?.host ?? host
  const organization =
    open === null
      ? null
      : (pool.view?.organizations.find((o) => o.key === open.organizationKey) ?? null)
  const show = (kind: OpenDialog['kind']) => (target: GrazrPoolOrganizationView) =>
    setOpen({ kind, organizationKey: target.key })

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
        apiHost={host}
        loading={pool.loading}
        loadError={pool.loadError}
        busy={pool.busy}
        actions={{
          onAddOrganization: () => setAdding(true),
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
          onOpenBilling: openBilling,
          onTurnOn: () => setApiDialog({ kind: 'on' }),
          onTurnOff: () => void pool.changeApiMode({ op: 'off', host: apiTarget }),
          onNext: () => void pool.changeApiMode({ op: 'next', host: apiTarget }),
          onUseOrganization: (member) =>
            void pool.changeApiMode({ op: 'use', host: member.host, label: member.label }),
          onAttest: (member) => setApiDialog({ kind: 'attest', member }),
          onRevokeAttest: (member) =>
            void pool.changeApiMode({
              op: 'attest',
              host: member.host,
              label: member.label,
              attested: false
            })
        }}
      />
      {apiDialog?.kind === 'on' && (
        <GrazrApiModeOnDialog
          hostLabel={apiHost?.hostLabel ?? hostLabel}
          skippedLabels={apiHost?.apiMode?.skipped_unattested.map((entry) => entry.label) ?? []}
          busy={pool.busy}
          onTurnOn={(onExhausted) =>
            pool.changeApiMode({
              op: 'on',
              host: apiTarget,
              onExhausted,
              allowUnattested: false
            })
          }
          onClose={() => setApiDialog(null)}
        />
      )}
      {apiDialog?.kind === 'attest' && (
        <GrazrApiModeAttestDialog
          label={apiDialog.member.label}
          busy={pool.busy}
          onConfirm={() =>
            pool.changeApiMode({
              op: 'attest',
              host: apiDialog.member.host,
              label: apiDialog.member.label,
              attested: true
            })
          }
          onOpenBilling={openBilling}
          onClose={() => setApiDialog(null)}
        />
      )}
      {adding && (
        <GrazrCreditAddDialog
          host={host}
          hostLabel={hostLabel}
          report={report}
          view={pool.view}
          busy={pool.busy}
          onAdd={pool.addOrganization}
          onClose={() => setAdding(false)}
        />
      )}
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
