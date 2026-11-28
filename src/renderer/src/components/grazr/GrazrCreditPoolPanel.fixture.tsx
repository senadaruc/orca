import { defineFixture } from '../../component-fixtures/component-fixture'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import type { GrazrApiMode } from '../../../../shared/grazr-status-report'
import type {
  GrazrPoolHostView,
  GrazrPoolOrganizationHost,
  GrazrPoolOrganizationView,
  GrazrPoolView
} from '../../../../shared/grazr-pool-view'
import { GrazrCreditPoolPanel } from './GrazrCreditPoolPanel'

const noop = (): void => {}
const DAY_MS = 86_400_000

const actions = {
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
  next: { id: 'team-local', label: 'team' },
  entered_by: 'user',
  helper_installed: true,
  paused_subscription_rotation: true
}

const localRef: GrazrHostRef = { kind: 'local' }
const buildBox: GrazrHostRef = { kind: 'ssh', sshTargetId: 'build-box' }

const local: GrazrPoolHostView = {
  hostKey: 'local',
  hostLabel: 'This Mac',
  host: localRef,
  local: true,
  status: 'pool',
  version: '0.4.7+fork.23',
  cliInstalled: true,
  message: null,
  mergeProblem: null,
  apiMode: apiOff
}
const remote: GrazrPoolHostView = {
  hostKey: 'ssh:build-box',
  hostLabel: 'build-box',
  host: buildBox,
  local: false,
  status: 'pool',
  version: '0.4.7+fork.23',
  cliInstalled: false,
  message: null,
  mergeProblem: null,
  apiMode: apiOff
}

function held(
  host: GrazrPoolHostView,
  fields: Partial<GrazrPoolOrganizationHost> & Pick<GrazrPoolOrganizationHost, 'label'>
): GrazrPoolOrganizationHost {
  return {
    hostKey: host.hostKey,
    hostLabel: host.hostLabel,
    host: host.host,
    id: `${fields.label}-${host.hostKey}`,
    accountId: null,
    keyPresent: true,
    keyStore: 'keychain',
    state: 'ready',
    remainingUsd: 0,
    active: false,
    attested: true,
    ...fields
  }
}

function organization(
  fields: Partial<GrazrPoolOrganizationView> & Pick<GrazrPoolOrganizationView, 'key' | 'label'>
): GrazrPoolOrganizationView {
  return {
    organizationId: fields.key,
    fingerprint: null,
    accountName: null,
    grantUsd: 200,
    remainingUsd: 200,
    reserveUsd: 0,
    renewsAt: '2026-12-14',
    emptyUntil: null,
    state: 'ready',
    unknownRuns: 0,
    reconciledAt: null,
    reconciledAgeMs: 3 * DAY_MS,
    figuresDiffer: false,
    hosts: [],
    ...fields
  }
}

const personal = organization({
  key: 'org-personal',
  label: 'personal',
  accountName: 'senad@example.com',
  grantUsd: 200,
  remainingUsd: 164.5,
  hosts: [
    held(local, { label: 'personal', remainingUsd: 164.5 }),
    held(remote, { label: 'personal', remainingUsd: 164.5 })
  ]
})
const studio = organization({
  key: 'org-studio',
  label: 'studio',
  accountName: 'Studio Max',
  grantUsd: 200,
  remainingUsd: 31.2,
  state: 'low',
  unknownRuns: 2,
  renewsAt: '2026-12-02',
  reconciledAgeMs: 19 * DAY_MS,
  figuresDiffer: true,
  hosts: [
    held(local, { label: 'studio', state: 'low', remainingUsd: 31.2 }),
    held(remote, { label: 'studio', state: 'ready', remainingUsd: 38.9, keyPresent: false })
  ]
})
const spent = organization({
  key: 'org-lab',
  label: 'lab',
  accountName: null,
  grantUsd: 100,
  remainingUsd: 0,
  state: 'empty',
  emptyUntil: '2026-12-20',
  renewsAt: '2026-12-20',
  reconciledAgeMs: null,
  hosts: [held(local, { label: 'lab', state: 'empty', attested: false })]
})
const keyless = organization({
  key: 'org-spare',
  label: 'spare',
  grantUsd: 100,
  remainingUsd: 100,
  state: 'no_key',
  hosts: [held(remote, { label: 'spare', state: 'no_key', keyPresent: false, keyStore: null })]
})

const populated: GrazrPoolView = {
  organizations: [personal, studio, spent, keyless],
  hosts: [local, remote],
  totals: { grantUsd: 600, remainingUsd: 195.7, uncertain: true }
}

const empty: GrazrPoolView = {
  organizations: [],
  hosts: [{ ...local, status: 'empty' }],
  totals: { grantUsd: 0, remainingUsd: 0, uncertain: false }
}

const tooOld: GrazrPoolView = {
  organizations: [personal],
  hosts: [
    { ...local, mergeProblem: 'the merge was refused: its engine answered with an error' },
    { ...remote, status: 'too-old', version: '0.4.5', cliInstalled: false }
  ],
  totals: { grantUsd: 200, remainingUsd: 164.5, uncertain: true }
}

function withApiMode(view: GrazrPoolView, apiMode: GrazrApiMode | null): GrazrPoolView {
  const activeId = apiMode?.active?.id
  return {
    ...view,
    hosts: view.hosts.map((host) => (host.hostKey === local.hostKey ? { ...host, apiMode } : host)),
    organizations: view.organizations.map((entry) => ({
      ...entry,
      hosts: entry.hosts.map((member) => ({ ...member, active: member.id === activeId }))
    }))
  }
}

const side = organization({
  key: 'org-side',
  label: 'side',
  accountName: 'side@example.com',
  grantUsd: 100,
  remainingUsd: 100,
  hosts: [held(local, { label: 'side', remainingUsd: 100, attested: false })]
})

const team = organization({
  key: 'org-team',
  label: 'team',
  accountName: 'Team Max',
  grantUsd: 200,
  remainingUsd: 120,
  hosts: [held(local, { label: 'team', remainingUsd: 120 })]
})

const onlyHere = (organizations: GrazrPoolOrganizationView[]): GrazrPoolView => ({
  organizations,
  hosts: [local],
  totals: { grantUsd: 600, remainingUsd: 395.7, uncertain: false }
})

const frame = (view: GrazrPoolView | null, loading = false): React.JSX.Element => (
  <div className="bg-background p-6">
    <GrazrCreditPoolPanel
      view={view}
      apiHost={localRef}
      linkedKeys={new Set()}
      loading={loading}
      loadError={null}
      busy={false}
      actions={actions}
    />
  </div>
)

export const emptyPool = defineFixture({ width: 672, render: () => frame(empty) })
export const threeOrganizations = defineFixture({ width: 672, render: () => frame(populated) })
export const hostTooOld = defineFixture({ width: 672, render: () => frame(tooOld) })
export const loading = defineFixture({ width: 672, render: () => frame(null, true) })
export const apiModeOff = defineFixture({
  width: 672,
  render: () => frame(onlyHere([personal, team, spent]))
})
export const apiModeOn = defineFixture({
  width: 672,
  render: () => frame(withApiMode(onlyHere([personal, team, spent]), apiOn))
})
export const apiModeSkipped = defineFixture({
  width: 672,
  render: () =>
    frame(
      withApiMode(onlyHere([personal, team, side, spent]), {
        ...apiOn,
        skipped_unattested: [{ id: 'side-local', label: 'side' }]
      })
    )
})
const withoutCli = (host: GrazrPoolHostView, name: string): GrazrPoolHostView => ({
  ...host,
  hostKey: `ssh:${name}`,
  hostLabel: name,
  host: { kind: 'ssh', sshTargetId: name },
  local: false,
  cliInstalled: false
})

const cliMissing: GrazrPoolView = {
  ...onlyHere([personal, team]),
  hosts: [
    { ...local, cliInstalled: false },
    withoutCli(remote, 'cloud-dev'),
    withoutCli(remote, 'cloud-dev2')
  ]
}

export const cliMissingOnThreeHosts = defineFixture({ width: 672, render: () => frame(cliMissing) })
// Radix opens a menu on pointerdown, not click.
export const cliMissingMenuOpen = defineFixture({
  width: 672,
  render: () => frame(cliMissing),
  interact: (frame) => {
    const menus = [...frame.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')]
    menus.at(-1)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  }
})
export const apiModeEngineTooOld = defineFixture({
  width: 672,
  render: () => frame(withApiMode(onlyHere([personal, team]), null))
})
