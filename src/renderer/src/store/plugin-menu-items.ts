import type { PluginHostListEntry } from '../../../preload/api-types'
import {
  PLUGIN_TERMINAL_MENU_READ_CAPABILITY,
  pluginMenuItemReadsTerminal,
  type PluginMenuItemContribution,
  type PluginMenuLocation,
  type PluginMenuPrimary
} from '../../../shared/plugins/contributions/plugin-menu-contribution'
import { pluginMenuPrimaryClaimsLink } from '../../../shared/plugins/contributions/plugin-menu-primary-link'
import {
  fromPlugin,
  installedPluginDisplayNames,
  isLivePlugin,
  usePluginListDerived,
  usePluginPanelsStore,
  type ActivePluginCommand
} from './plugin-panels'

/** A terminal menu item of an enabled plugin, bound to that plugin's own command. */
export type ActivePluginTerminalMenuItem = {
  key: string
  location: PluginMenuLocation
  title: string
  when: NonNullable<PluginMenuItemContribution['when']>
  /** Granted `terminal:read`: the command may receive selection, link and cwd. */
  readsTerminal: boolean
  /** A `terminal/link` item that takes the direct click of the links this names. */
  primary?: PluginMenuPrimary
  command: ActivePluginCommand
}

export type PluginTerminalMenuGroup = {
  pluginKey: string
  pluginName: string
  items: ActivePluginTerminalMenuItem[]
}

export function collectPluginTerminalMenuGroups(
  plugins: readonly PluginHostListEntry[],
  location: PluginMenuLocation
): PluginTerminalMenuGroup[] {
  const names = installedPluginDisplayNames(plugins)
  return plugins.filter(isLivePlugin).flatMap((plugin) => {
    const readsTerminal = plugin.capabilities.some(
      (capability) => capability.kind === PLUGIN_TERMINAL_MENU_READ_CAPABILITY
    )
    const items = (plugin.menus ?? []).flatMap((declared) => {
      const command = plugin.commands.find((candidate) => candidate.id === declared.command)
      if (declared.location !== location || !command) {
        return []
      }
      const when = declared.when ?? 'always'
      // Why: selection and link are terminal output, which needs terminal:read.
      if (
        (pluginMenuItemReadsTerminal(declared) && !readsTerminal) ||
        (location === 'terminal/link' && when === 'selection')
      ) {
        return []
      }
      return [
        {
          key: `${plugin.pluginKey}/${declared.location}/${declared.command}`,
          location,
          title: declared.title || command.title,
          when,
          readsTerminal,
          ...(location === 'terminal/link' && declared.primary
            ? { primary: declared.primary }
            : {}),
          command: fromPlugin(plugin, command, names)
        }
      ]
    })
    return items.length > 0
      ? [
          {
            pluginKey: plugin.pluginKey,
            pluginName: names.get(plugin.pluginKey) ?? plugin.name,
            items
          }
        ]
      : []
  })
}

/** The item that takes this link's direct click: the first live plugin's, in list order. */
export function findPluginPrimaryLinkItem(
  groups: readonly PluginTerminalMenuGroup[],
  url: string
): ActivePluginTerminalMenuItem | null {
  for (const group of groups) {
    const item = group.items.find(
      (candidate) => candidate.primary && pluginMenuPrimaryClaimsLink(candidate.primary, url)
    )
    if (item) {
      return item
    }
  }
  return null
}

const linkGroupsByList = new WeakMap<readonly PluginHostListEntry[], PluginTerminalMenuGroup[]>()

function pluginTerminalLinkMenuGroups(
  plugins: readonly PluginHostListEntry[]
): PluginTerminalMenuGroup[] {
  let groups = linkGroupsByList.get(plugins)
  if (!groups) {
    groups = collectPluginTerminalMenuGroups(plugins, 'terminal/link')
    linkGroupsByList.set(plugins, groups)
  }
  return groups
}

/** The primary item for a link from the current plugin list, for clicks and hover hints. */
export function resolvePluginPrimaryLinkItem(url: string): ActivePluginTerminalMenuItem | null {
  return findPluginPrimaryLinkItem(
    pluginTerminalLinkMenuGroups(usePluginPanelsStore.getState().plugins),
    url
  )
}

// Why module-level: usePluginListDerived memoizes on the derive function's identity.
const COLLECT_BY_LOCATION: Record<
  PluginMenuLocation,
  (plugins: readonly PluginHostListEntry[]) => PluginTerminalMenuGroup[]
> = {
  'terminal/context': (plugins) => collectPluginTerminalMenuGroups(plugins, 'terminal/context'),
  'terminal/link': pluginTerminalLinkMenuGroups
}

export function usePluginTerminalMenuGroups(
  location: PluginMenuLocation
): PluginTerminalMenuGroup[] {
  return usePluginListDerived(COLLECT_BY_LOCATION[location])
}
