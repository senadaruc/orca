import type {
  GrazrActionResult,
  GrazrPoolApi,
  GrazrPoolHostActionResult
} from '../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../shared/grazr-host'
import { GrazrPoolLabelSchema, GrazrPoolSettingSchema } from '../../shared/grazr-pool-fields'
import { buildGrazrPoolView } from '../../shared/grazr-pool-view'
import { translateMain } from '../i18n/main-i18n'
import type { GrazrPoolCoordinator } from './grazr-pool-coordinator'
import { grazrPoolReadiness, sendGrazrPoolKeys } from './grazr-pool-key-transfer'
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

  async function removeOn(host: GrazrHostRef, label: string): Promise<GrazrPoolHostActionResult> {
    if (!GrazrPoolLabelSchema.safeParse(label).success) {
      const message = translateMain(
        'grazr.main.poolLabelUnusable',
        'The label {{label}} cannot be removed from Orca; rename it on that host first.',
        { label }
      )
      return { host, hostLabel: '', label, result: { ok: false, message } }
    }
    const { hostLabel, result } = await onPoolHost(host, () =>
      deps.grazr.removePoolOrganization(host, label)
    )
    return { host, hostLabel, label, result }
  }

  return {
    async poolGet() {
      return buildGrazrPoolView(await deps.coordinator.readHosts(), deps.now())
    },
    async poolSet({ host, label, field, value }) {
      const setting = GrazrPoolSettingSchema.safeParse({ field, value })
      if (!setting.success) {
        return {
          ok: false,
          message: translateMain('grazr.main.poolBadValue', '{{value}} is not a valid {{field}}.', {
            value,
            field
          })
        }
      }
      const { result } = await onPoolHost(host, () =>
        deps.grazr.setPoolField(host, label, setting.data)
      )
      deps.coordinator.kick()
      return result
    },
    async poolRemove(request) {
      let results: GrazrPoolHostActionResult[]
      if (request.scope === 'host') {
        results = [await removeOn(request.host, request.label)]
      } else {
        const view = buildGrazrPoolView(await deps.coordinator.readHosts(), deps.now())
        const organization = view.organizations.find(
          (candidate) => candidate.key === request.organizationKey
        )
        results = await Promise.all(
          (organization?.hosts ?? []).map((entry) => removeOn(entry.host, entry.label))
        )
      }
      deps.coordinator.kick()
      return results
    },
    async poolSendKeys(request) {
      const result = await sendGrazrPoolKeys(deps, request)
      deps.coordinator.kick()
      return result
    },
    poolCliInstall: async (host) =>
      (await onPoolHost(host, () => deps.grazr.cliInstall(host))).result
  }
}
