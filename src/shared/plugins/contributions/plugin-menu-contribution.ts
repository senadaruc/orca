import { z, type RefinementCtx } from 'zod'
import { safePluginDisplayText } from '../manifest/plugin-display-text'
import { pluginCommandIdSchema } from '../manifest/plugin-manifest-fields'
import { pluginFieldDoc } from '../manifest/plugin-schema-field-docs'

/** First release that reads `contributes.menus`. */
export const PLUGIN_MENUS_SINCE = '1.4.253'
export const PLUGIN_MENU_ITEM_LIMIT = 16
export const PLUGIN_MENU_TITLE_MAX_LENGTH = 64
export const PLUGIN_MENU_LOCATIONS = ['terminal/context', 'terminal/link'] as const
export type PluginMenuLocation = (typeof PLUGIN_MENU_LOCATIONS)[number]
export const PLUGIN_MENU_WHEN = ['always', 'selection', 'link'] as const
/** Links whose direct click a `terminal/link` item may take over. */
export const PLUGIN_MENU_PRIMARY = ['reviewLink'] as const
export type PluginMenuPrimary = (typeof PLUGIN_MENU_PRIMARY)[number]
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
          'Which menu the item joins. `terminal/context`: the right-click menu of a terminal pane, local or SSH. `terminal/link`: the menu a click on an http or https link in a terminal pane opens, after Orca’s own entries; needs the `terminal:read` capability.',
          SINCE,
          ['terminal/context']
        )
      ),
    command: pluginCommandIdSchema.meta(
      pluginFieldDoc(
        'Id of a command this plugin contributes in `contributes.commands`. A worker command receives what was right-clicked or clicked as its `args`.',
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
          '`selection`: only while text is selected. `link`: only on an http or https link. `always` (the default): every time. `selection` and `link` need the `terminal:read` capability. A `terminal/link` item always has a link, so it takes only `always` or `link`.',
          SINCE,
          ['selection']
        )
      ),
    primary: z
      .enum(PLUGIN_MENU_PRIMARY)
      .optional()
      .meta(
        pluginFieldDoc(
          '`reviewLink`: on a link to a GitLab merge request (`/<project>/-/merge_requests/<n>`) or a GitHub pull request (`/<owner>/<repo>/pull/<n>`), on any host, the item takes the place of Orca’s own first entry: it is listed first with the Cmd/Ctrl+click shortcut, a Cmd/Ctrl+click on the link runs it, and Shift+Cmd/Ctrl+click still opens the browser. On any other link it is an ordinary item. Only on `terminal/link`, one per plugin; when several plugins set it, the first in Orca’s plugin list takes the link and the others stay ordinary items.',
          SINCE,
          ['reviewLink']
        )
      )
  })
  .strict()
  .meta({
    id: 'MenuItemContribution',
    description: `An item in one of Orca’s menus, shown under the plugin’s name. Requires the \`declarative\` profile. A \`terminal/context\` worker command's handler gets \`args\` \`{ source: 'terminal', workspaceId: string | null, paneKey: string, terminalId?: string, selectionText?: string, selectionTruncated?: true, linkUrl?: string, cwd?: string }\`: \`workspaceId\` and \`paneKey\` as \`agent.status.changed\` names them (null for the floating terminal), \`terminalId\` as \`terminal.read\` takes it. \`selectionText\` (cut at ${PLUGIN_TERMINAL_MENU_SELECTION_MAX_LENGTH} UTF-16 units, then \`selectionTruncated\`), \`linkUrl\` (an http or https link under the pointer, at most ${PLUGIN_TERMINAL_MENU_LINK_MAX_LENGTH} characters) and \`cwd\` (the terminal's directory on its host) come only with \`terminal:read\`. A \`terminal/link\` command gets the same \`args\` with \`linkUrl\` always set to the clicked link and no selection fields.`
  })

export type PluginMenuItemContribution = z.infer<typeof pluginMenuItemContributionSchema>

/** Items that pass terminal output (selection or link) to their command need `terminal:read`. */
export function pluginMenuItemReadsTerminal(item: { location: string; when?: string }): boolean {
  return item.location === 'terminal/link' || item.when === 'selection' || item.when === 'link'
}

export function validatePluginMenus(
  manifest: {
    contributes: {
      commands: readonly { id: string }[]
      menus: readonly { location: string; command: string; when?: string; primary?: string }[]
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
  const primaries = new Set<string>()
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
    if (item.location === 'terminal/link' && item.when === 'selection') {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'when'],
        message: 'a terminal/link item has a link and never a selection: use "always" or "link"'
      })
    }
    if (item.primary !== undefined) {
      if (item.location !== 'terminal/link') {
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'primary'],
          message: 'primary applies only to a terminal/link item'
        })
      } else if (primaries.has(item.primary)) {
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'primary'],
          message: `another terminal/link item is already primary for ${item.primary}`
        })
      }
      primaries.add(item.primary)
    }
    if (pluginMenuItemReadsTerminal(item) && !canRead) {
      const field = item.location === 'terminal/link' ? 'location' : 'when'
      ctx.addIssue({
        code: 'custom',
        path: [...path, field],
        message: `${item[field]} requires the ${PLUGIN_TERMINAL_MENU_READ_CAPABILITY} capability`
      })
    }
  }
}
