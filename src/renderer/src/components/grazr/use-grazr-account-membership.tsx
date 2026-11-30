import { useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { GrazrActionResult } from '../../../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import { grazrOrderWith, grazrOrderWithout } from '../../../../shared/grazr-rotation-membership'
import type { GrazrStatusReport } from '../../../../shared/grazr-status-report'
import { GrazrAccountDeleteDialog } from './GrazrAccountDeleteDialog'
import type { GrazrAccountListActions } from './GrazrAccountList'

// Disable, Enable and Delete on a host's subscription accounts, and the Delete confirmation.
export function useGrazrAccountMembership({
  host,
  hostLabel,
  report,
  busy,
  run
}: {
  host: GrazrHostRef
  hostLabel: string
  report: GrazrStatusReport | null
  busy: boolean
  run: (action: () => Promise<GrazrActionResult>) => Promise<GrazrActionResult | null>
}): Pick<GrazrAccountListActions, 'onSetDisabled' | 'onDelete'> & { dialog: React.ReactNode } {
  const [deleting, setDeleting] = useState<string | null>(null)

  // Why: disabling the active account leaves Claude on it; the engine only stops rotating back to it.
  async function setDisabled(name: string, disabled: boolean): Promise<void> {
    if (report === null) {
      return
    }
    const names = disabled ? grazrOrderWithout(report, name) : grazrOrderWith(report, name)
    if (names === null) {
      toast.error(
        translate(
          'grazr.dialog.refusal.lastInRotation',
          'The only account in the rotation. Enable another one first.'
        )
      )
      return
    }
    const result = await run(() => window.api.grazr.setAccounts(host, names))
    if (result?.ok && disabled && report.active?.name === name) {
      toast.message(
        translate(
          'grazr.dialog.disabledStaysActive',
          '{{account}} stays active until the next swap',
          { account: name }
        )
      )
    }
  }

  async function remove(name: string): Promise<void> {
    if ((await run(() => window.api.grazr.removeAccount(host, name)))?.ok) {
      setDeleting(null)
    }
  }

  return {
    onSetDisabled: (name, disabled) => void setDisabled(name, disabled),
    onDelete: setDeleting,
    dialog: deleting !== null && (
      <GrazrAccountDeleteDialog
        name={deleting}
        hostLabel={hostLabel}
        busy={busy}
        onDelete={() => void remove(deleting)}
        onClose={() => setDeleting(null)}
      />
    )
  }
}
