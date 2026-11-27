import type { RuntimeStore } from '../../runtime-store-contract'
import type { RuntimeBrowserCommandHost } from './browser-command-contracts'

/** The store's `browserDefaultProfileIdByHostId`, or null where the host cannot save settings. */
export function browserDefaultProfileSettings(
  store: Pick<RuntimeStore, 'getSettings' | 'updateSettings'> | null
): ReturnType<NonNullable<RuntimeBrowserCommandHost['getBrowserDefaultProfiles']>> {
  if (!store?.updateSettings) {
    return null
  }
  return {
    read: () => store.getSettings().browserDefaultProfileIdByHostId ?? {},
    // Why notify: the running renderer resolves new tabs from its own copy of settings.
    write: (next) =>
      store.updateSettings?.({ browserDefaultProfileIdByHostId: next }, { notifyListeners: true })
  }
}
