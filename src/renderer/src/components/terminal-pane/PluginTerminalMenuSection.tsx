import { Fragment } from 'react'
import { Blocks } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import {
  usePluginTerminalMenuGroups,
  type ActivePluginTerminalMenuItem
} from '@/store/plugin-menu-items'

export type PluginTerminalMenuTarget = {
  hasSelection: boolean
  /** The http(s) link under the right-click, if any. */
  linkUrl: string | null
  onRun: (item: ActivePluginTerminalMenuItem) => void
}

function isShown(item: ActivePluginTerminalMenuItem, target: PluginTerminalMenuTarget): boolean {
  if (item.when === 'selection') {
    return target.hasSelection
  }
  if (item.when === 'link') {
    return target.linkUrl !== null
  }
  return true
}

/** Plugin items under each plugin's name, so a plugin cannot pass for one of Orca's own. */
export function PluginTerminalMenuSection({
  target
}: {
  target: PluginTerminalMenuTarget
}): React.JSX.Element | null {
  const groups = usePluginTerminalMenuGroups('terminal/context')
    .map((group) => ({ ...group, items: group.items.filter((item) => isShown(item, target)) }))
    .filter((group) => group.items.length > 0)
  if (groups.length === 0) {
    return null
  }
  return (
    <>
      <DropdownMenuSeparator />
      {groups.map((group) => (
        <Fragment key={group.pluginKey}>
          <DropdownMenuLabel>{group.pluginName}</DropdownMenuLabel>
          {group.items.map((item) => (
            <DropdownMenuItem key={item.key} onSelect={() => target.onRun(item)}>
              <Blocks />
              {item.title}
            </DropdownMenuItem>
          ))}
        </Fragment>
      ))}
    </>
  )
}
