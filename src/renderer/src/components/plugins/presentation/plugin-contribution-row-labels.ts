import { translate } from '@/i18n/i18n'
import type { PluginContribution } from './plugin-contributions'

export function withMode(
  kindLabel: string,
  mode: 'light' | 'dark' | 'unknown' | undefined
): string {
  if (mode === 'dark') {
    return `${kindLabel} · ${translate('auto.components.settings.pluginContributions.dark', 'Dark')}`
  }
  if (mode === 'light') {
    return `${kindLabel} · ${translate('auto.components.settings.pluginContributions.light', 'Light')}`
  }
  return kindLabel
}

/** Each item's text, or its id when it shows only an icon. */
export function statusBarItemTitles(
  items: readonly { id: string; text?: string }[] | undefined
): string[] {
  return (items ?? []).map((item) => item.text || item.id)
}

export function statusBarContributionRows(titles: readonly string[]): PluginContribution[] {
  const detail = translate('auto.components.settings.pluginContributions.statusBar', 'Status bar')
  return titles.map((title, index) => ({
    key: `statusBarItems:${index}`,
    kind: 'statusBarItems',
    title,
    detail,
    tone: 'default'
  }))
}

export type MenuContributionItem = { title: string; location: string; primary?: string }

/** Each item's own title, else its command's, with the menu it joins. */
export function menuContributionItems(
  items:
    | readonly { command: string; title?: string; location: string; primary?: string }[]
    | undefined,
  commands: readonly { id: string; title: string }[]
): MenuContributionItem[] {
  return (items ?? []).map((item) => ({
    title:
      item.title || commands.find((command) => command.id === item.command)?.title || item.command,
    location: item.location,
    ...(item.primary ? { primary: item.primary } : {})
  }))
}

function menuLocationLabel(item: MenuContributionItem): string {
  if (item.location === 'terminal/link' && item.primary === 'reviewLink') {
    return translate(
      'auto.components.settings.pluginContributions.terminalLinkMenuReviewPrimary',
      'Terminal link menu · Primary action for merge request and pull request links'
    )
  }
  return item.location === 'terminal/link'
    ? translate(
        'auto.components.settings.pluginContributions.terminalLinkMenu',
        'Terminal link menu'
      )
    : translate(
        'auto.components.settings.pluginContributions.terminalMenu',
        'Terminal right-click menu'
      )
}

export function menuContributionRows(items: readonly MenuContributionItem[]): PluginContribution[] {
  return items.map((item, index) => ({
    key: `menus:${index}`,
    kind: 'menus',
    title: item.title,
    detail: menuLocationLabel(item),
    tone: 'default'
  }))
}
