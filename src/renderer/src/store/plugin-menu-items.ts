import type { PluginHostListEntry } from '../../../preload/api-types'
import {
  PLUGIN_TERMINAL_MENU_READ_CAPABILITY,
  type PluginMenuItemContribution
} from '../../../shared/plugins/contributions/plugin-menu-contribution'
import {
  fromPlugin,
  installedPluginDisplayNames,
  isLivePlugin,
  usePluginListDerived,
  type ActivePluginCommand
} from './plugin-panels'

/** A terminal right-click item of an enabled plugin, bound to that plugin's own command. */
export type ActivePluginTerminalMenuItem = {
  key: string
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
  plugins: readonly PluginHostListEntry[]
): PluginTerminalMenuGroup[] {
  const names = installedPluginDisplayNames(plugins)
  return plugins.filter(isLivePlugin).flatMap((plugin) => {
    const readsTerminal = plugin.capabilities.some(
      (capability) => capability.kind === PLUGIN_TERMINAL_MENU_READ_CAPABILITY
    )
    const items = (plugin.menus ?? []).flatMap((declared) => {
      const command = plugin.commands.find((candidate) => candidate.id === declared.command)
      if (declared.location !== 'terminal/context' || !command) {
        return []
      }
      const when = declared.when ?? 'always'
      // Why: selection and link are terminal output, which needs terminal:read.
      if (when !== 'always' && !readsTerminal) {
        return []
      }
      return [
        {
          key: `${plugin.pluginKey}/${declared.location}/${declared.command}`,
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

export function usePluginTerminalMenuGroups(): PluginTerminalMenuGroup[] {
  return usePluginListDerived(collectPluginTerminalMenuGroups)
}
