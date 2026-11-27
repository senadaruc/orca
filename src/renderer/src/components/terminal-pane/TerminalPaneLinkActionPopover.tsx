import { LinkActionPopover } from '@/components/link-actions/LinkActionPopover'
import type { LinkActionGroup } from '@/components/link-actions/link-action-request'
import { usePluginTerminalMenuGroups } from '@/store/plugin-menu-items'
import type { TerminalPaneController } from './use-terminal-pane-controller'
import { runPluginTerminalMenuItem } from './plugin-terminal-menu-run'
import { pluginTerminalMenuLink } from '../../../../shared/plugins/contributions/plugin-terminal-menu-args'

/** The terminal link menu, with plugins' `terminal/link` items after Orca's own entries. */
export function TerminalPaneLinkActionPopover({
  controller
}: {
  controller: TerminalPaneController
}): React.JSX.Element {
  const {
    closeTerminalLinkActions,
    cwd,
    managerRef,
    paneCwdRef,
    paneTransportsRef,
    tabId,
    terminalLinkActionRequest: request,
    worktreeId
  } = controller
  const groups = usePluginTerminalMenuGroups('terminal/link')
  const linkUrl = request?.kind === 'url' ? pluginTerminalMenuLink(request.linkUrl ?? null) : null
  const pane =
    linkUrl && groups.length > 0
      ? managerRef.current?.getPanes().find((candidate) => candidate.id === request?.paneId)
      : undefined
  const actionGroups: LinkActionGroup[] =
    linkUrl && pane
      ? groups.map((group) => ({
          key: group.pluginKey,
          label: group.pluginName,
          actions: group.items.map((item) => ({
            key: item.key,
            label: item.title,
            run: () =>
              runPluginTerminalMenuItem(item, {
                pane,
                tabId,
                worktreeId,
                ptyId: paneTransportsRef.current.get(pane.id)?.getPtyId() ?? null,
                cwd: paneCwdRef.current.get(pane.id)?.cwd || cwd || null,
                linkUrl
              })
          }))
        }))
      : []

  return (
    <LinkActionPopover
      request={request}
      onClose={closeTerminalLinkActions}
      actionGroups={actionGroups}
    />
  )
}
