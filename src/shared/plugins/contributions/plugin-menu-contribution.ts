import { z, type RefinementCtx } from 'zod'
import { safePluginDisplayText } from '../manifest/plugin-display-text'
import { pluginCommandIdSchema } from '../manifest/plugin-manifest-fields'
import { pluginFieldDoc } from '../manifest/plugin-schema-field-docs'

/** First release that reads `contributes.menus`. */
export const PLUGIN_MENUS_SINCE = '1.4.253'
export const PLUGIN_MENU_ITEM_LIMIT = 16
export const PLUGIN_MENU_TITLE_MAX_LENGTH = 64
export const PLUGIN_MENU_LOCATIONS = ['terminal/context'] as const
export const PLUGIN_MENU_WHEN = ['always', 'selection', 'link'] as const
/** Terminal output reaches the command only with this capability. */
export const PLUGIN_TERMINAL_MENU_READ_CAPABILITY = 'terminal:read'
/** UTF-16 code units of selection passed on; longer selections are cut and flagged. */
export const PLUGIN_TERMINAL_MENU_SELECTION_MAX_LENGTH = 16 * 1024
/** Longer links are left out rather than cut. */
export const PLUGIN_TERMINAL_MENU_LINK_MAX_LENGTH = 2048

const SINCE = PLUGIN_MENUS_SINCE

export const pluginMenuItemContributionSchema = z
  .object({
    location: z
      .enum(PLUGIN_MENU_LOCATIONS)
      .meta(
        pluginFieldDoc(
          'Which menu the item joins. `terminal/context`: the right-click menu of a terminal pane, local or SSH.',
          SINCE,
          ['terminal/context']
        )
      ),
    command: pluginCommandIdSchema.meta(
      pluginFieldDoc(
        'Id of a command this plugin contributes in `contributes.commands`. A worker command receives what was right-clicked as its `args`.',
        SINCE,
        ['chat.share']
      )
    ),
    title: safePluginDisplayText(z.string().min(1).max(PLUGIN_MENU_TITLE_MAX_LENGTH))
      .optional()
      .meta(
        pluginFieldDoc("Text of the item. Defaults to the command's title.", SINCE, [
          'Share in team chat'
        ])
      ),
    when: z
      .enum(PLUGIN_MENU_WHEN)
      .optional()
      .meta(
        pluginFieldDoc(
          '`selection`: only while text is selected. `link`: only on an http or https link. `always` (the default): every time. `selection` and `link` need the `terminal:read` capability.',
          SINCE,
          ['selection']
        )
      )
  })
  .strict()
  .meta({
    id: 'MenuItemContribution',
    description: `An item in one of Orca’s menus, shown under the plugin’s name. Requires the \`declarative\` profile. A \`terminal/context\` worker command's handler gets \`args\` \`{ source: 'terminal', workspaceId: string | null, paneKey: string, terminalId?: string, selectionText?: string, selectionTruncated?: true, linkUrl?: string, cwd?: string }\`: \`workspaceId\` and \`paneKey\` as \`agent.status.changed\` names them (null for the floating terminal), \`terminalId\` as \`terminal.read\` takes it. \`selectionText\` (cut at ${PLUGIN_TERMINAL_MENU_SELECTION_MAX_LENGTH} UTF-16 units, then \`selectionTruncated\`), \`linkUrl\` (an http or https link under the pointer, at most ${PLUGIN_TERMINAL_MENU_LINK_MAX_LENGTH} characters) and \`cwd\` (the terminal's directory on its host) come only with \`terminal:read\`.`
  })

export type PluginMenuItemContribution = z.infer<typeof pluginMenuItemContributionSchema>

export function validatePluginMenus(
  manifest: {
    contributes: {
      commands: readonly { id: string }[]
      menus: readonly { location: string; command: string; when?: string }[]
    }
    capabilities: readonly { kind: string }[]
  },
  ctx: RefinementCtx
): void {
  const commands = new Set(manifest.contributes.commands.map((command) => command.id))
  const canRead = manifest.capabilities.some(
    (capability) => capability.kind === PLUGIN_TERMINAL_MENU_READ_CAPABILITY
  )
  const placed = new Set<string>()
  for (const [index, item] of manifest.contributes.menus.entries()) {
    const path = ['contributes', 'menus', index]
    if (!commands.has(item.command)) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'command'],
        message: `unknown contributed command: ${item.command}`
      })
    }
    const key = `${item.location}\u0000${item.command}`
    if (placed.has(key)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `duplicate menu item: ${item.command} in ${item.location}`
      })
    }
    placed.add(key)
    if ((item.when === 'selection' || item.when === 'link') && !canRead) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'when'],
        message: `${item.when} requires the ${PLUGIN_TERMINAL_MENU_READ_CAPABILITY} capability`
      })
    }
  }
}
