import { toast } from 'sonner'
import type { ManagedPane } from '@/lib/pane-manager/pane-manager-types'
import { executePluginCommand } from '@/lib/plugin-command-execution'
import type { ActivePluginTerminalMenuItem } from '@/store/plugin-menu-items'
import { translate } from '@/i18n/i18n'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { buildPluginTerminalMenuArgs } from '../../../../shared/plugins/contributions/plugin-terminal-menu-args'
import { readTerminalClipboardSelection } from './clipboard/terminal-clipboard-selection-text'
import { resolveTerminalHandleForPane } from './clipboard/terminal-handle-copy'
import { readTerminalContextMenuLink } from './links/terminal-context-menu-link'

/** Runs a plugin's terminal right-click item with what was right-clicked as its `args`. */
export function runPluginTerminalMenuItem(
  item: ActivePluginTerminalMenuItem,
  context: {
    pane: ManagedPane
    tabId: string
    worktreeId: string
    ptyId: string | null
    cwd: string | null
  }
): void {
  const { pane, tabId } = context
  // Why before any await: the selection may change once the terminal has focus again.
  const selection = item.readsTerminal ? readTerminalClipboardSelection(pane.terminal) : ''
  const linkUrl = readTerminalContextMenuLink(pane.terminal)
  pane.terminal.focus()
  void resolveTerminalHandleForPane({
    tabId,
    leafId: pane.leafId,
    ptyId: context.ptyId,
    callRuntime: window.api.runtime.call
  })
    .catch(() => null)
    .then((terminalId) =>
      executePluginCommand(
        item.command,
        'plugin-palette',
        buildPluginTerminalMenuArgs({
          worktreeId: context.worktreeId,
          paneKey: makePaneKey(tabId, pane.leafId),
          terminalId,
          readsTerminal: item.readsTerminal,
          selection,
          linkUrl,
          cwd: context.cwd
        })
      )
    )
    .catch(() => {
      toast.error(translate('auto.App.pluginCommandFailed', 'Could not run the plugin command.'))
    })
}
