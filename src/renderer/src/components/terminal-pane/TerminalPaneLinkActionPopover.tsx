import { useMemo } from 'react'
import { LinkActionPopover } from '@/components/link-actions/LinkActionPopover'
import type { LinkActionGroup } from '@/components/link-actions/link-action-request'
import { usePluginTerminalMenuGroups } from '@/store/plugin-menu-items'
import type { TerminalPaneController } from './use-terminal-pane-controller'
import { createPluginTerminalLinkItemRunner } from './plugin-terminal-menu-run'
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
  const runItem = useMemo(
    () =>
      createPluginTerminalLinkItemRunner({
        managerRef,
        paneTransportsRef,
        paneCwdRef,
        cwd,
        tabId,
        worktreeId
      }),
    [managerRef, paneTransportsRef, paneCwdRef, cwd, tabId, worktreeId]
  )
  const linkUrl = request?.kind === 'url' ? pluginTerminalMenuLink(request.linkUrl ?? null) : null
  const paneId = request?.paneId
  const hasPane =
    groups.length > 0 &&
    Boolean(managerRef.current?.getPanes().some((candidate) => candidate.id === paneId))
  const actionGroups: LinkActionGroup[] =
    linkUrl !== null && paneId !== undefined && hasPane
      ? groups.flatMap((group) => {
          // Why: the primary item already leads the menu; listing it again would repeat it.
          const items = group.items.filter((item) => item.key !== request?.pluginPrimaryKey)
          return items.length > 0
            ? [
                {
                  key: group.pluginKey,
                  label: group.pluginName,
                  actions: items.map((item) => ({
                    key: item.key,
                    plugin: true,
                    label: item.title,
                    run: () => runItem(item, paneId, linkUrl)
                  }))
                }
              ]
            : []
        })
      : []

  return (
    <LinkActionPopover
      request={request}
      onClose={closeTerminalLinkActions}
      actionGroups={actionGroups}
    />
  )
}
