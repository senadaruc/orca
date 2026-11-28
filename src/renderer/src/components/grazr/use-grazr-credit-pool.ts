import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  GrazrActionResult,
  GrazrApiModeRequest,
  GrazrPoolAddRequest,
  GrazrPoolAddResult,
  GrazrPoolHostActionResult,
  GrazrPoolRemoveRequest,
  GrazrPoolSendKeysRequest,
  GrazrPoolSendKeysResult,
  GrazrPoolSetRequest
} from '../../../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import type { GrazrPoolView } from '../../../../shared/grazr-pool-view'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Why: a host's failure names the host, since one request can touch several.
function reportFailures(results: readonly GrazrPoolHostActionResult[]): boolean {
  let allOk = true
  for (const { hostLabel, result } of results) {
    if (!result.ok) {
      allOk = false
      toast.error(`${hostLabel}: ${result.message}`)
    }
  }
  return allOk
}

export type GrazrCreditPool = {
  view: GrazrPoolView | null
  loading: boolean
  loadError: string | null
  busy: boolean
  refresh: () => Promise<void>
  /** Each request in turn, stopping at the first host that refuses; true when all took. */
  applySettings: (requests: readonly GrazrPoolSetRequest[]) => Promise<boolean>
  removeOrganization: (request: GrazrPoolRemoveRequest) => Promise<boolean>
  sendKeys: (request: GrazrPoolSendKeysRequest) => Promise<GrazrPoolSendKeysResult | null>
  installCli: (host: GrazrHostRef) => Promise<void>
  addOrganization: (request: GrazrPoolAddRequest) => Promise<GrazrPoolAddResult | null>
  /** True when the host's engine took the change. */
  changeApiMode: (request: GrazrApiModeRequest) => Promise<boolean>
}

function apiModeDone(request: GrazrApiModeRequest): string {
  switch (request.op) {
    case 'on':
      return translate('grazr.dialog.credits.apiMode.turnedOn', 'Sessions use API credits now')
    case 'off':
      return translate(
        'grazr.dialog.credits.apiMode.turnedOff',
        'Sessions are back on the subscription accounts'
      )
    case 'use':
      return translate('grazr.dialog.credits.apiMode.usingNow', 'Sessions use {{label}} now', {
        label: request.label
      })
    case 'next':
      return translate(
        'grazr.dialog.credits.apiMode.switched',
        'Sessions use the next organization now'
      )
    case 'attest':
      return request.attested
        ? translate('grazr.dialog.credits.apiMode.attested', 'Confirmed for {{label}}', {
            label: request.label
          })
        : translate(
            'grazr.dialog.credits.apiMode.unattested',
            'Confirmation withdrawn for {{label}}',
            {
              label: request.label
            }
          )
  }
}

/** The credit pool across every host, read on the dialog's cadence and when the window regains focus. */
export function useGrazrCreditPool(pollMs: number): GrazrCreditPool {
  const [view, setView] = useState<GrazrPoolView | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setView(await window.api.grazr.poolGet())
      setLoadError(null)
    } catch (error) {
      setLoadError(messageOf(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), pollMs)
    const onFocus = (): void => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh, pollMs])

  // Why: busy is set at once so a double click cannot double-submit.
  const guarded = useCallback(
    async <T>(action: () => Promise<T>, fallback: T): Promise<T> => {
      if (busyRef.current) {
        return fallback
      }
      busyRef.current = true
      setBusy(true)
      try {
        return await action()
      } catch (error) {
        toast.error(messageOf(error))
        return fallback
      } finally {
        busyRef.current = false
        setBusy(false)
        await refresh()
      }
    },
    [refresh]
  )

  const applySettings = useCallback(
    (requests: readonly GrazrPoolSetRequest[]) =>
      guarded(async () => {
        for (const request of requests) {
          if (!reportFailures(await window.api.grazr.poolSet(request))) {
            return false
          }
        }
        return true
      }, false),
    [guarded]
  )

  const removeOrganization = useCallback(
    (request: GrazrPoolRemoveRequest) =>
      guarded(async () => reportFailures(await window.api.grazr.poolRemove(request)), false),
    [guarded]
  )

  const sendKeys = useCallback(
    (request: GrazrPoolSendKeysRequest) =>
      guarded<GrazrPoolSendKeysResult | null>(() => window.api.grazr.poolSendKeys(request), null),
    [guarded]
  )

  const installCli = useCallback(
    (host: GrazrHostRef) =>
      guarded(async () => {
        const result: GrazrActionResult = await window.api.grazr.poolCliInstall(host)
        if (result.ok) {
          toast.success(
            translate('grazr.dialog.credits.cliInstalled', 'The grazr command is installed.')
          )
        } else {
          toast.error(result.message)
        }
      }, undefined),
    [guarded]
  )

  const addOrganization = useCallback(
    (request: GrazrPoolAddRequest) =>
      guarded<GrazrPoolAddResult | null>(() => window.api.grazr.poolAdd(request), null),
    [guarded]
  )

  const changeApiMode = useCallback(
    (request: GrazrApiModeRequest) =>
      guarded(async () => {
        const result = await window.api.grazr.poolApiMode(request)
        if (!result.ok) {
          toast.error(result.message)
          return false
        }
        toast.success(apiModeDone(request))
        // The engine's own words: an environment or a hook that keeps API mode from working.
        for (const warning of result.warnings) {
          toast.warning(warning)
        }
        return true
      }, false),
    [guarded]
  )

  return {
    view,
    loading,
    loadError,
    busy,
    refresh,
    applySettings,
    removeOrganization,
    sendKeys,
    installCli,
    addOrganization,
    changeApiMode
  }
}
