import TerminalContextMenu from './TerminalContextMenu'
import type { TerminalPaneController } from './use-terminal-pane-controller'
import { canCloseTerminalPane, terminalPaneCloseLabel } from './terminal-pane-close-affordance'
import { terminalPaneMenuAddToChat } from './clipboard/terminal-pane-menu-copy-actions'
import { readTerminalContextMenuLink } from './links/terminal-context-menu-link'
import { runPluginTerminalMenuItem } from './plugin-terminal-menu-run'
import { pluginTerminalMenuLink } from '../../../../shared/plugins/contributions/plugin-terminal-menu-args'

export function TerminalPaneContextMenu({
  controller
}: {
  controller: TerminalPaneController
}): React.JSX.Element {
  const {
    contextMenu,
    contextMenuCanContinueInNewSession,
    contextMenuCanToggleChat,
    contextMenuIsChatView,
    cwd,
    expandedPaneId,
    handleContextMenuToggleNativeChat,
    isTabPinned,
    keybindings,
    menuAgentSessionId,
    menuPaneHasCustomTitle,
    openQuickCommandEditor,
    paneCwdRef,
    paneTransportsRef,
    quickCommandHostLoadFailed,
    quickCommandHostOwnershipPending,
    quickCommandRepoId,
    quickCommandRepoLabel,
    showSplitButton,
    tabId,
    visibleQuickCommandHosts,
    worktreeId
  } = controller
  const menuPane = contextMenu.menuPane
  const addToChat = contextMenu.open ? terminalPaneMenuAddToChat(menuPane, tabId, worktreeId) : null

  return (
    <TerminalContextMenu
      open={contextMenu.open}
      onOpenChange={contextMenu.setOpen}
      menuPoint={contextMenu.point}
      menuOpenedAtRef={contextMenu.menuOpenedAtRef}
      canClosePane={canCloseTerminalPane({
        paneCount: contextMenu.paneCount,
        showSplitButton,
        isTabPinned
      })}
      closePaneLabel={terminalPaneCloseLabel(contextMenu.paneCount)}
      canExpandPane={contextMenu.paneCount > 1}
      canEqualizePaneSizes={contextMenu.paneCount > 1 && expandedPaneId === null}
      menuPaneIsExpanded={
        contextMenu.menuPaneId !== null && contextMenu.menuPaneId === expandedPaneId
      }
      onCopy={() => void contextMenu.onCopy()}
      addToChat={addToChat}
      onSelectAll={contextMenu.onSelectAll}
      onPaste={() => void contextMenu.onPaste()}
      onSplitRight={contextMenu.onSplitRight}
      onSplitDown={contextMenu.onSplitDown}
      keybindings={keybindings}
      onEqualizePaneSizes={contextMenu.onEqualizePaneSizes}
      onClosePane={contextMenu.onClosePane}
      onClearScreen={contextMenu.onClearScreen}
      onResetTerminal={contextMenu.onResetTerminal}
      canContinueAgentSessionInNewSession={contextMenuCanContinueInNewSession}
      onContinueAgentSessionInNewSession={contextMenu.onContinueAgentSessionInNewSession}
      onForkAgentSession={() => void contextMenu.onForkAgentSession()}
      canToggleNativeChat={contextMenuCanToggleChat}
      isNativeChatView={contextMenuIsChatView}
      onToggleNativeChat={handleContextMenuToggleNativeChat}
      onCopyAgentSessionContext={() => void contextMenu.onCopyAgentSessionContext()}
      quickCommandHosts={visibleQuickCommandHosts}
      quickCommandHostLoadFailed={quickCommandHostLoadFailed}
      quickCommandHostOwnershipPending={quickCommandHostOwnershipPending}
      quickCommandRepoLabel={quickCommandRepoLabel}
      onQuickCommand={contextMenu.onQuickCommand}
      pluginMenuTarget={{
        // Add to chat appears for exactly a non-blank selection, as selection items do.
        hasSelection: addToChat !== null,
        linkUrl: menuPane
          ? pluginTerminalMenuLink(readTerminalContextMenuLink(menuPane.terminal))
          : null,
        onRun: (item) => {
          if (menuPane) {
            runPluginTerminalMenuItem(item, {
              pane: menuPane,
              tabId,
              worktreeId,
              ptyId: paneTransportsRef.current.get(menuPane.id)?.getPtyId() ?? null,
              cwd: paneCwdRef.current.get(menuPane.id)?.cwd || cwd || null
            })
          }
        }
      }}
      onAddQuickCommand={(hostId) =>
        quickCommandRepoId
          ? openQuickCommandEditor({ type: 'repo', repoId: quickCommandRepoId }, hostId)
          : openQuickCommandEditor({ type: 'global' }, hostId)
      }
      onToggleExpand={contextMenu.onToggleExpand}
      onSetTitle={contextMenu.onSetTitle}
      onClearPaneTitle={contextMenu.onClearPaneTitle}
      canClearPaneTitle={menuPaneHasCustomTitle}
      onCopyTerminalId={() => void contextMenu.onCopyTerminalId()}
      onCopyPaneId={contextMenu.onCopyPaneId}
      canCopyAgentSessionId={menuAgentSessionId !== null}
      onCopyAgentSessionId={() => void contextMenu.onCopyAgentSessionId()}
    />
  )
}
