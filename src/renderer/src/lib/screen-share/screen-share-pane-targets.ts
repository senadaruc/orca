// @protected-copy: names what a screen share captures, in the consent picker and the sharing pill.
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { Tab } from '../../../../shared/tab-types'

const GROUP_PANE_PREFIX = 'group:'
export const PLUGIN_PANEL_PANE_ID = 'plugin-panel'

/**
 * What is shared: `kind` is host wording; `title` comes from the content (a shell or program sets a
 * terminal's title, a web page its tab's) and must be shown as attributed data, never as wording.
 */
export type ScreenShareTargetName = { kind: string; title: string | null }

export type ScreenSharePaneOption = { paneId: string; name: ScreenShareTargetName }

// Why a cap: a content-set title must not crowd out the host wording around it.
const MAX_TITLE_LENGTH = 80

export function screenShareTargetLabel(name: ScreenShareTargetName): string {
  return name.title ? `${name.kind} · ${name.title}` : name.kind
}

/**
 * Where a pane is drawn. Terminals, chats and browsers render in retained overlays anchored over
 * their tab group's body, not inside it, so `restrictTarget` is the visible overlay (Element
 * Capture keeps only it, without menus drawn over it) and `cropTarget` is the region it covers.
 */
export type ScreenSharePaneRegion = {
  restrictTarget: HTMLElement | null
  cropTarget: HTMLElement
}

function isPainted(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected) {
    return false
  }
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) {
    return false
  }
  const style = getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'
}

// Why: Element Capture refuses a root that is not its own stacking context.
function isRestrictable(element: HTMLElement): boolean {
  return getComputedStyle(element).isolation === 'isolate'
}

function queryByAttribute(attribute: string, value: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(value)}"]`)
}

function overlayForTab(tab: Tab): HTMLElement | null {
  if (tab.contentType === 'terminal') {
    return queryByAttribute('data-terminal-overlay-tab-id', tab.entityId)
  }
  if (tab.contentType === 'browser') {
    return queryByAttribute('data-browser-overlay-tab-id', tab.entityId)
  }
  if (tab.contentType === 'agent-session') {
    return queryByAttribute('data-structured-agent-session-overlay-tab-id', tab.id)
  }
  // Editors and simulators draw inside the group body, which is cropped instead.
  return null
}

function activeGroupTab(groupId: string, worktreeId: string | null): Tab | null {
  const state = useAppStore.getState()
  if (!worktreeId) {
    return null
  }
  const group = state.groupsByWorktree[worktreeId]?.find((entry) => entry.id === groupId)
  if (!group?.activeTabId) {
    return null
  }
  return (
    state.unifiedTabsByWorktree[worktreeId]?.find((tab) => tab.id === group.activeTabId) ?? null
  )
}

function tabKindLabel(tab: Tab): string {
  if (tab.contentType === 'terminal') {
    return translate('screenShare.pane.kind.terminal', 'Terminal')
  }
  if (tab.contentType === 'agent-session') {
    return translate('screenShare.pane.kind.chat', 'Chat')
  }
  if (tab.contentType === 'browser') {
    return translate('screenShare.pane.kind.browser', 'Browser')
  }
  if (tab.contentType === 'simulator') {
    return translate('screenShare.pane.kind.simulator', 'Simulator')
  }
  return translate('screenShare.pane.kind.editor', 'Editor')
}

/** The panes of the active workspace that are on screen now, plus an open plugin panel. */
export function listScreenSharePanes(): ScreenSharePaneOption[] {
  const state = useAppStore.getState()
  const worktreeId = state.activeWorktreeId
  const options: ScreenSharePaneOption[] = []
  for (const group of worktreeId ? (state.groupsByWorktree[worktreeId] ?? []) : []) {
    const tab = activeGroupTab(group.id, worktreeId)
    if (!tab || !isPainted(queryByAttribute('data-tab-group-body-id', group.id))) {
      continue
    }
    const title = (tab.customLabel?.trim() || tab.label).trim().slice(0, MAX_TITLE_LENGTH)
    options.push({
      paneId: `${GROUP_PANE_PREFIX}${group.id}`,
      name: { kind: tabKindLabel(tab), title: title || null }
    })
  }
  if (isPainted(document.querySelector<HTMLElement>('[data-plugin-panel-surface]'))) {
    options.push({
      paneId: PLUGIN_PANEL_PANE_ID,
      // The plugin's own panel title stays out: it is plugin-controlled.
      name: { kind: translate('screenShare.pane.pluginPanel', 'Plugin panel'), title: null }
    })
  }
  return options
}

/** False once the pane was closed, as opposed to merely not drawn (another workspace is shown). */
export function screenSharePaneExists(paneId: string, worktreeId: string | null): boolean {
  if (paneId === PLUGIN_PANEL_PANE_ID) {
    return document.querySelector('[data-plugin-panel-surface]') !== null
  }
  const groupId = paneId.slice(GROUP_PANE_PREFIX.length)
  const groups = worktreeId ? useAppStore.getState().groupsByWorktree[worktreeId] : undefined
  return groups?.some((group) => group.id === groupId) === true
}

/** Null while the pane is not drawn in `worktreeId` (the active workspace by default). */
export function resolveScreenSharePaneRegion(
  paneId: string,
  worktreeId: string | null = useAppStore.getState().activeWorktreeId
): ScreenSharePaneRegion | null {
  if (paneId === PLUGIN_PANEL_PANE_ID) {
    const surface = document.querySelector<HTMLElement>('[data-plugin-panel-surface]')
    return isPainted(surface)
      ? { restrictTarget: isRestrictable(surface) ? surface : null, cropTarget: surface }
      : null
  }
  if (!paneId.startsWith(GROUP_PANE_PREFIX)) {
    return null
  }
  const groupId = paneId.slice(GROUP_PANE_PREFIX.length)
  const body = queryByAttribute('data-tab-group-body-id', groupId)
  const tab = activeGroupTab(groupId, worktreeId)
  if (!tab || !isPainted(body)) {
    return null
  }
  const overlay = overlayForTab(tab)
  return {
    restrictTarget: isPainted(overlay) && isRestrictable(overlay) ? overlay : null,
    cropTarget: body
  }
}
