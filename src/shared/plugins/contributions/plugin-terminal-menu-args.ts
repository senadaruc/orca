import { FLOATING_TERMINAL_WORKTREE_ID } from '../../constants'
import {
  PLUGIN_TERMINAL_MENU_LINK_MAX_LENGTH,
  PLUGIN_TERMINAL_MENU_SELECTION_MAX_LENGTH
} from './plugin-menu-contribution'

/** What a terminal menu item's worker command receives as `args`; plain data only. A
 *  `terminal/link` item always gets `linkUrl` and never the selection. */
export type PluginTerminalMenuArgs = {
  source: 'terminal'
  /** As `agent.status.changed` names it; null for the floating terminal. */
  workspaceId: string | null
  paneKey: string
  /** As `terminal.read` and `terminal.sendText` take it; absent when Orca cannot resolve it. */
  terminalId?: string
  selectionText?: string
  selectionTruncated?: true
  linkUrl?: string
  cwd?: string
}

function hasPluginTerminalMenuSelection(selection: string): boolean {
  return selection.trim().length > 0
}

/** An http(s) URL short enough to pass whole, else null: a cut URL would point elsewhere. */
export function pluginTerminalMenuLink(candidate: string | null): string | null {
  if (!candidate || candidate.length > PLUGIN_TERMINAL_MENU_LINK_MAX_LENGTH) {
    return null
  }
  try {
    const { protocol } = new URL(candidate)
    return protocol === 'http:' || protocol === 'https:' ? candidate : null
  } catch {
    return null
  }
}

function capSelection(
  selection: string
): Pick<PluginTerminalMenuArgs, 'selectionText' | 'selectionTruncated'> {
  if (!hasPluginTerminalMenuSelection(selection)) {
    return {}
  }
  if (selection.length <= PLUGIN_TERMINAL_MENU_SELECTION_MAX_LENGTH) {
    return { selectionText: selection }
  }
  let end = PLUGIN_TERMINAL_MENU_SELECTION_MAX_LENGTH
  const last = selection.charCodeAt(end - 1)
  // Why: never end on half of a surrogate pair.
  if (last >= 0xd800 && last <= 0xdbff) {
    end -= 1
  }
  return { selectionText: selection.slice(0, end), selectionTruncated: true }
}

export function buildPluginTerminalMenuArgs(input: {
  worktreeId: string
  paneKey: string
  terminalId: string | null
  /** Granted `terminal:read`; without it no terminal output leaves the renderer. */
  readsTerminal: boolean
  selection: string
  linkUrl: string | null
  cwd: string | null
}): PluginTerminalMenuArgs {
  const link = input.readsTerminal ? pluginTerminalMenuLink(input.linkUrl) : null
  return {
    source: 'terminal',
    workspaceId: input.worktreeId === FLOATING_TERMINAL_WORKTREE_ID ? null : input.worktreeId,
    paneKey: input.paneKey,
    ...(input.terminalId ? { terminalId: input.terminalId } : {}),
    ...(input.readsTerminal ? capSelection(input.selection) : {}),
    ...(link ? { linkUrl: link } : {}),
    ...(input.readsTerminal && input.cwd ? { cwd: input.cwd } : {})
  }
}
