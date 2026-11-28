import { useMemo, useState } from 'react'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsFormControls'
import { translate } from '@/i18n/i18n'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import {
  buildGrazrRotationView,
  type GrazrWindowView
} from '../../../../shared/grazr-rotation-view'
import type { GrazrStatusReport } from '../../../../shared/grazr-status-report'
import { grazrAccountGroups } from './grazr-account-groups'
import { GrazrAccountList, type GrazrAccountListActions } from './GrazrAccountList'
import { GrazrClockRing } from './GrazrClockRing'
import { GrazrCreditOrganizationEntry, GrazrCreditPoolPanel } from './GrazrCreditPoolPanel'
import { GrazrRotationControls } from './GrazrRotationControls'
import { GrazrSyncSection } from './GrazrSyncSection'
import { useGrazrCreditPoolSection } from './use-grazr-credit-pool-section'

// The dialog's body once the host's status is read: the ring, the accounts by sign-in, rotation, API credits, sync.
export function GrazrAccountsOverview({
  host,
  hostLabel,
  report,
  now,
  busy,
  terminalAvailable,
  accountActions,
  onRotatingChange
}: {
  host: GrazrHostRef
  hostLabel: string
  report: GrazrStatusReport
  now: Date
  busy: boolean
  terminalAvailable: boolean
  accountActions: GrazrAccountListActions
  onRotatingChange: (checked: boolean) => void
}): React.JSX.Element {
  const [windowView, setWindowView] = useState<GrazrWindowView>('session')
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const view = useMemo(
    () => buildGrazrRotationView(report, windowView, now, timeZone),
    [report, windowView, now, timeZone]
  )
  const credit = useGrazrCreditPoolSection({ host, hostLabel, report })
  const poolView = credit.pool.view
  const { groups, linkedKeys } = useMemo(
    () => grazrAccountGroups(view.rows, report, poolView?.organizations ?? [], host),
    [view.rows, report, poolView, host]
  )
  return (
    <>
      <div className="flex justify-center">
        <SettingsSegmentedControl<GrazrWindowView>
          ariaLabel={translate('grazr.dialog.windowLabel', 'Usage window')}
          value={windowView}
          onChange={setWindowView}
          options={[
            { value: 'weekly', label: translate('grazr.dialog.window.weekly', 'Week') },
            { value: 'session', label: translate('grazr.dialog.window.session', '5h') }
          ]}
        />
      </div>
      <GrazrClockRing
        segments={view.segments}
        centre={view.centre}
        modelScopes={view.modelScopes}
      />
      <GrazrAccountList
        groups={groups}
        actionsDisabled={busy}
        terminalAvailable={terminalAvailable}
        actions={accountActions}
        renderOrganization={(organization) =>
          poolView && (
            <GrazrCreditOrganizationEntry
              view={poolView}
              apiHost={host}
              organization={organization}
              linked
              busy={credit.pool.busy}
              actions={credit.actions}
            />
          )
        }
      />
      <GrazrRotationControls
        rotating={report.settings.enabled}
        busy={busy}
        onRotatingChange={onRotatingChange}
      />
      <GrazrCreditPoolPanel
        view={poolView}
        apiHost={host}
        linkedKeys={linkedKeys}
        loading={credit.pool.loading}
        loadError={credit.pool.loadError}
        busy={credit.pool.busy}
        actions={credit.actions}
      />
      <GrazrSyncSection
        host={host}
        onReauthenticate={terminalAvailable ? accountActions.onLogin : null}
      />
      {credit.dialogs}
    </>
  )
}
