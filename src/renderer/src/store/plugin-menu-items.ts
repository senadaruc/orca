import type { PluginHostListEntry } from '../../../preload/api-types'
import {
  PLUGIN_TERMINAL_MENU_READ_CAPABILITY,
  pluginMenuItemReadsTerminal,
  type PluginMenuItemContribution,
  type PluginMenuLocation
} from '../../../shared/plugins/contributions/plugin-menu-contribution'
import {
  fromPlugin,
  installedPluginDisplayNames,
  isLivePlugin,
  usePluginListDerived,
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

// Why module-level: usePluginListDerived memoizes on the derive function's identity.
const COLLECT_BY_LOCATION: Record<
  PluginMenuLocation,
  (plugins: readonly PluginHostListEntry[]) => PluginTerminalMenuGroup[]
> = {
  'terminal/context': (plugins) => collectPluginTerminalMenuGroups(plugins, 'terminal/context'),
  'terminal/link': (plugins) => collectPluginTerminalMenuGroups(plugins, 'terminal/link')
}

export function usePluginTerminalMenuGroups(
  location: PluginMenuLocation
): PluginTerminalMenuGroup[] {
  return usePluginListDerived(COLLECT_BY_LOCATION[location])
}
