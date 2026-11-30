import { defineFixture } from '../../component-fixtures/component-fixture'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import type {
  GrazrPoolHostView,
  GrazrPoolOrganizationView,
  GrazrPoolView
} from '../../../../shared/grazr-pool-view'
import { buildGrazrRotationView } from '../../../../shared/grazr-rotation-view'
import {
  parseGrazrStatusReport,
  type GrazrApiMode,
  type GrazrStatusReport
} from '../../../../shared/grazr-status-report'
import { grazrAccountGroups } from './grazr-account-groups'
import { GrazrAccountList } from './GrazrAccountList'
import { GrazrClockRing } from './GrazrClockRing'
import { GrazrCreditOrganizationEntry, GrazrCreditPoolPanel } from './GrazrCreditPoolPanel'
import { GrazrRotationControls } from './GrazrRotationControls'

const noop = (): void => {}
const NOW = new Date('2026-11-28T10:00:00Z')
const NOW_S = NOW.getTime() / 1000
const ZONE = 'Europe/Zurich'
const localRef: GrazrHostRef = { kind: 'local' }

const ultra = { type: 'claude_max', tier: 'default_claude_max_20x', seat_tier: null }
const team5x = { type: 'claude_team', tier: null, seat_tier: 'team_tier_5x' }
const win = (group: string, scope: string | null, remaining: number, resets_at: string) => ({
  kind: group,
  group,
  scope,
  remaining,
  resets_at
})
const week = (left: number, at: string) => [
  win('weekly', null, left, at),
  win('weekly', 'Fable', left + 8, at)
]

const parsed = parseGrazrStatusReport(
  JSON.stringify({
    version: '0.4.7+fork.24',
    installed: true,
    active: { id: 'a1', name: 'senad@example.com' },
    order: [
      'senad@example.com',
      'senad.home@example.com',
      'senad@imperum.example',
      'senad@imperum.example:personal-org',
      'senad@cloud.example',
      'lab@example.com',
      'old@example.com'
    ],
    settings: { enabled: true, model_limits: true, thresholds: { session: 15, weekly: 20 } },
    accounts: [
      {
        id: 'a1',
        name: 'senad@example.com',
        email: 'senad@example.com',
        organization: "senad@example.com's Organization",
        plan: ultra,
        updated: NOW_S - 3600,
        parked: false,
        unused_reset: { holds: true },
        snapshot: week(55, '2026-12-04T13:00:00Z')
      },
      {
        id: 'a2',
        name: 'senad.home@example.com',
        email: 'senad.home@example.com',
        plan: ultra,
        updated: NOW_S - 600,
        parked: true,
        snapshot: week(81, '2026-12-05T05:00:00Z')
      },
      {
        id: 'a3',
        name: 'senad@imperum.example',
        email: 'senad@imperum.example',
        organization: 'Imperum',
        plan: team5x,
        updated: NOW_S - 7200,
        parked: true,
        unused_reset: { holds: true },
        snapshot: [
          win('session', null, 100, '2026-11-28T14:00:00Z'),
          win('weekly', null, 0, '2026-11-29T17:59:00Z'),
          win('weekly', 'Fable', 0, '2026-11-29T17:59:00Z')
        ]
      },
      {
        id: 'a4',
        name: 'senad@imperum.example:personal-org',
        email: 'Senad@Imperum.example',
        organization: "Senad@Imperum.example's Organization",
        plan: ultra,
        updated: NOW_S - 7200,
        parked: true,
        unused_reset: { holds: true },
        snapshot: [
          win('weekly', null, 0, '2026-12-03T04:00:00Z'),
          win('weekly', 'Fable', 26, '2026-12-03T04:00:00Z')
        ]
      },
      {
        id: 'a5',
        name: 'senad@cloud.example',
        email: 'senad@cloud.example',
        plan: { type: 'claude_pro', tier: null, seat_tier: null },
        updated: NOW_S - 86_400 * 2,
        parked: true,
        blocked: 'the saved login was refused',
        snapshot: week(40, '2026-12-01T17:59:00Z')
      },
      {
        id: 'a6',
        name: 'lab@example.com',
        email: 'lab@example.com',
        plan: { type: 'claude_max', tier: 'default_claude_max_5x', seat_tier: null },
        updated: null,
        parked: true,
        first_reading_due: true,
        snapshot: null
      },
      // Left out of the order: disabled.
      {
        id: 'a7',
        name: 'spare@example.com',
        email: 'spare@example.com',
        plan: { type: 'claude_pro', tier: null, seat_tier: null },
        updated: NOW_S - 1800,
        parked: true,
        snapshot: week(70, '2026-12-02T09:00:00Z')
      }
    ]
  })
)
if (parsed === null) {
  throw new Error('the report fixture does not parse')
}
const report: GrazrStatusReport = parsed

const apiOff: GrazrApiMode = {
  enabled: false,
  since: null,
  active: null,
  next: { id: 'personal-local', label: 'personal' },
  on_exhausted: 'subscription',
  entered_by: null,
  allow_unattested: false,
  skipped_unattested: [],
  helper_installed: false,
  paused_subscription_rotation: false
}
const apiOn: GrazrApiMode = {
  ...apiOff,
  enabled: true,
  since: '2026-11-28T08:00:00Z',
  active: { id: 'personal-local', label: 'personal' },
  next: { id: 'spare-local', label: 'spare' },
  entered_by: 'user',
  helper_installed: true,
  paused_subscription_rotation: true,
  skipped_unattested: [{ id: 'imperum-local', label: 'imperum' }]
}

const local: GrazrPoolHostView = {
  hostKey: 'local',
  hostLabel: 'This Mac',
  host: localRef,
  local: true,
  status: 'pool',
  version: '0.4.7+fork.24',
  cliInstalled: true,
  message: null,
  mergeProblem: null,
  apiMode: apiOff
}

function organization(
  label: string,
  accountId: string | null,
  fields: Partial<GrazrPoolOrganizationView>,
  attested = true
): GrazrPoolOrganizationView {
  const remainingUsd = fields.remainingUsd ?? 200
  const state = fields.state ?? 'ready'
  return {
    key: `org-${label}`,
    organizationId: `org-${label}`,
    fingerprint: null,
    label,
    accountName: null,
    grantUsd: 200,
    remainingUsd,
    reserveUsd: 0,
    renewsAt: '2026-12-14',
    emptyUntil: null,
    state,
    unknownRuns: 0,
    reconciledAt: null,
    reconciledAgeMs: 3 * 86_400_000,
    figuresDiffer: false,
    ...fields,
    hosts: [
      {
        hostKey: local.hostKey,
        hostLabel: local.hostLabel,
        host: localRef,
        id: `${label}-local`,
        label,
        accountId,
        keyPresent: true,
        keyStore: 'keychain',
        state,
        remainingUsd,
        active: false,
        attested
      }
    ]
  }
}

const organizations = [
  organization('personal', 'a1', { remainingUsd: 164.5 }),
  organization(
    'imperum',
    'a3',
    { remainingUsd: 31.2, state: 'low', renewsAt: '2026-12-02' },
    false
  ),
  organization('spare', null, { grantUsd: 100, remainingUsd: 100 })
]

function poolOf(apiMode: GrazrApiMode): GrazrPoolView {
  return {
    organizations: organizations.map((entry) => ({
      ...entry,
      hosts: entry.hosts.map((member) => ({ ...member, active: member.id === apiMode.active?.id }))
    })),
    hosts: [{ ...local, apiMode }],
    totals: { grantUsd: 500, remainingUsd: 295.7, uncertain: false }
  }
}

const accountActions = {
  onSwap: noop,
  onLogin: noop,
  onUseReset: noop,
  onSetDisabled: noop,
  onDelete: noop
}
const creditActions = {
  onAddOrganization: noop,
  onInstallCli: noop,
  onCopyCommand: noop,
  onRetry: noop,
  onSetRemaining: noop,
  onEdit: noop,
  onSendKeys: noop,
  onMarkNotEmpty: noop,
  onRemove: noop,
  onOpenBilling: noop,
  onUseOrganization: noop,
  onAttest: noop,
  onRevokeAttest: noop,
  onTurnOn: noop,
  onTurnOff: noop,
  onNext: noop
}

type FrameOptions = {
  apiMode?: GrazrApiMode
  /** The sign-ins to show, by e-mail or name; all when absent. The screenshot stops at 900px. */
  signIns?: readonly string[]
  ring?: boolean
  credits?: boolean
  terminalAvailable?: boolean
}

function frame({
  apiMode = apiOff,
  signIns,
  ring = false,
  credits = false,
  terminalAvailable = true
}: FrameOptions): React.JSX.Element {
  const pool = poolOf(apiMode)
  const view = buildGrazrRotationView(report, 'weekly', NOW, ZONE)
  const { groups, linkedKeys } = grazrAccountGroups(view.rows, report, pool.organizations, localRef)
  const shown = signIns ? groups.filter((group) => signIns.includes(group.label)) : groups
  return (
    <div className="space-y-4 bg-dialog-surface p-6">
      {ring && (
        <GrazrClockRing
          segments={view.segments}
          centre={view.centre}
          modelScopes={view.modelScopes}
        />
      )}
      <GrazrAccountList
        groups={shown}
        actionsDisabled={false}
        terminalAvailable={terminalAvailable}
        actions={accountActions}
        renderOrganization={(entry) => (
          <GrazrCreditOrganizationEntry
            view={pool}
            apiHost={localRef}
            organization={entry}
            linked
            busy={false}
            actions={creditActions}
          />
        )}
      />
      {credits && (
        <>
          <GrazrRotationControls rotating busy={false} onRotatingChange={noop} />
          <GrazrCreditPoolPanel
            view={pool}
            apiHost={localRef}
            linkedKeys={linkedKeys}
            loading={false}
            loadError={null}
            busy={false}
            actions={creditActions}
          />
        </>
      )}
    </div>
  )
}

const TEAM = 'senad@imperum.example'
const FIRST_TWO = ['senad@example.com', 'senad.home@example.com']
const REST = ['senad@cloud.example', 'lab@example.com', 'old@example.com']
const SPARE = 'spare@example.com'

export const ringActiveAndNext = defineFixture({
  width: 672,
  render: () => frame({ ring: true, signIns: FIRST_TWO })
})
export const twoPlansSpent = defineFixture({ width: 672, render: () => frame({ signIns: [TEAM] }) })
export const blockedUnreadMissing = defineFixture({
  width: 672,
  render: () => frame({ signIns: REST })
})
export const creditsUnlinked = defineFixture({
  width: 672,
  render: () => frame({ signIns: [], credits: true })
})
export const apiModeOn = defineFixture({
  width: 672,
  render: () => frame({ apiMode: apiOn, signIns: [FIRST_TWO[0], TEAM], credits: true })
})
export const narrowNoWorkspace = defineFixture({
  width: 420,
  render: () => frame({ signIns: [FIRST_TWO[0], TEAM], terminalAvailable: false })
})
// Radix opens a menu on pointerdown, not click.
export const parkedResetMenu = defineFixture({
  width: 672,
  render: () => frame({ signIns: [TEAM] }),
  interact: (root) => {
    root
      .querySelector<HTMLButtonElement>('button[aria-label="Account actions"]')
      ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  }
})
export const disabledAccount = defineFixture({
  width: 672,
  render: () => frame({ signIns: [FIRST_TWO[0], SPARE] })
})
export const disabledAccountMenu = defineFixture({
  width: 672,
  render: () => frame({ signIns: [SPARE] }),
  interact: (root) => {
    root
      .querySelector<HTMLButtonElement>('button[aria-label="Account actions"]')
      ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  }
})
export const activeAccountMenu = defineFixture({
  width: 672,
  render: () => frame({ signIns: [FIRST_TWO[0]] }),
  interact: (root) => {
    root
      .querySelector<HTMLButtonElement>('button[aria-label="Account actions"]')
      ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  }
})
