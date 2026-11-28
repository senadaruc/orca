import type {
  GrazrActionResult,
  GrazrPoolApi,
  GrazrPoolHostActionResult
} from '../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../shared/grazr-host'
import {
  GrazrPoolLabelSchema,
  GrazrPoolSettingSchema,
  type GrazrPoolHostField,
  type GrazrPoolSharedField
} from '../../shared/grazr-pool-fields'
import { buildGrazrPoolView } from '../../shared/grazr-pool-view'
import { translateMain } from '../i18n/main-i18n'
import type { GrazrPoolCoordinator } from './grazr-pool-coordinator'
import { changeGrazrApiMode } from './grazr-pool-api-mode'
import { grazrPoolReadiness } from './grazr-pool-failure'
import { sendGrazrPoolKeys } from './grazr-pool-key-transfer'
import { addGrazrPoolOrganization } from './grazr-pool-organization-add'
import type { GrazrService } from './grazr-service'

export type GrazrPoolApiDeps = {
  grazr: Pick<
    GrazrService,
    'status' | 'onHost' | 'setPoolField' | 'removePoolOrganization' | 'cliInstall'
  >
  coordinator: Pick<GrazrPoolCoordinator, 'readHosts' | 'kick'>
  // Epoch milliseconds.
  now: () => number
}

export function createGrazrPoolApi(deps: GrazrPoolApiDeps): GrazrPoolApi {
  // Why: an engine from before the pool answers `org` with its usage text, so it is turned away first.
  async function onPoolHost(
    host: GrazrHostRef,
    task: () => Promise<GrazrActionResult>
  ): Promise<{ hostLabel: string; result: GrazrActionResult }> {
    const status = await deps.grazr.status(host).catch(() => null)
    const unready = grazrPoolReadiness(status)
    return {
      hostLabel: status?.label ?? '',
      result: unready === null ? await task() : { ok: false, message: unready.message }
    }
  }

  // Why: a label read from a host is checked like one a person typed before it reaches that engine.
  async function onPoolLabel(
    host: GrazrHostRef,
    label: string,
    unusable: string,
    task: () => Promise<GrazrActionResult>
  ): Promise<GrazrPoolHostActionResult> {
    if (!GrazrPoolLabelSchema.safeParse(label).success) {
      return { host, hostLabel: '', label, result: { ok: false, message: unusable } }
    }
    const { hostLabel, result } = await onPoolHost(host, task)
    return { host, hostLabel, label, result }
  }

  const removeOn = (host: GrazrHostRef, label: string): Promise<GrazrPoolHostActionResult> =>
    onPoolLabel(
      host,
      label,
      translateMain(
        'grazr.main.poolLabelUnusable',
        'The label {{label}} cannot be removed from Orca; rename it on that host first.',
        { label }
      ),
      () => deps.grazr.removePoolOrganization(host, label)
    )

  function setOn(
    host: GrazrHostRef,
    label: string,
    field: GrazrPoolHostField | GrazrPoolSharedField,
    value: string
  ): Promise<GrazrPoolHostActionResult> {
    const setting = GrazrPoolSettingSchema.safeParse({ field, value })
    if (!setting.success) {
      const message = translateMain(
        'grazr.main.poolBadValue',
        '{{value}} is not a valid {{field}}.',
        { value, field }
      )
      return Promise.resolve({ host, hostLabel: '', label, result: { ok: false, message } })
    }
    return onPoolLabel(
      host,
      label,
      translateMain(
        'grazr.main.poolLabelUnsettable',
        'The label {{label}} cannot be changed from Orca; rename it on that host first.',
        { label }
      ),
      () => deps.grazr.setPoolField(host, label, setting.data)
    )
  }

  // Every host that has the organization now, each by its own label.
  async function organizationHosts(
    organizationKey: string
  ): Promise<{ host: GrazrHostRef; label: string }[]> {
    const view = buildGrazrPoolView(await deps.coordinator.readHosts(), deps.now())
    return view.organizations.find((candidate) => candidate.key === organizationKey)?.hosts ?? []
  }

  return {
    async poolGet() {
      return buildGrazrPoolView(await deps.coordinator.readHosts(), deps.now())
    },
    async poolSet(request) {
      const targets =
        request.scope === 'host'
          ? [{ host: request.host, label: request.label }]
          : await organizationHosts(request.organizationKey)
      const results = await Promise.all(
        targets.map(({ host, label }) => setOn(host, label, request.field, request.value))
      )
      deps.coordinator.kick()
      return results
    },
    async poolRemove(request) {
      const targets =
        request.scope === 'host'
          ? [{ host: request.host, label: request.label }]
          : await organizationHosts(request.organizationKey)
      const results = await Promise.all(targets.map(({ host, label }) => removeOn(host, label)))
      deps.coordinator.kick()
      return results
    },
    async poolSendKeys(request) {
      const result = await sendGrazrPoolKeys(deps, request)
      deps.coordinator.kick()
      return result
    },
    async poolAdd(request) {
      const result = await addGrazrPoolOrganization(deps, request)
      if (result.ok) {
        deps.coordinator.kick()
      }
      return result
    },
    async poolApiMode(request) {
      const result = await changeGrazrApiMode(deps, request)
      if (result.ok) {
        deps.coordinator.kick()
      }
      return result
    },
    poolCliInstall: async (host) =>
      (await onPoolHost(host, () => deps.grazr.cliInstall(host))).result
  }
}
