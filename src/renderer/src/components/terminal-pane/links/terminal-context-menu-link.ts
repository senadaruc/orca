import type { Terminal } from '@xterm/xterm'
import { getTerminalBufferPositionForMouseEvent } from '../terminal-mouse-buffer-position'
import { findTerminalHttpLinkAtBufferPosition } from '../../../../../shared/terminal/links/terminal-link-buffer-hit-testing'
import { findTerminalForgeReferenceUrlAtBufferPosition } from './forge-references/terminal-forge-reference-link-provider'

// Why: xterm keeps OSC 8 targets private; its link handler's hover/leave is the public view.
const hoveredOscLinks = new WeakMap<Terminal, string>()
const contextMenuLinks = new WeakMap<Terminal, string>()

export function setHoveredTerminalOscLink(terminal: Terminal, target: string | null): void {
  if (target === null) {
    hoveredOscLinks.delete(terminal)
  } else {
    hoveredOscLinks.set(terminal, target)
  }
}

/** Records the link under a right-click (plain-text URL at the pointer, else the hovered OSC 8
 *  target, else a resolved `!123`/`#123` reference); a null pointer clears it, as for a
 *  right-click on the pane title. */
export function rememberTerminalContextMenuLink(
  terminal: Terminal,
  pointer: MouseEvent | null
): void {
  const position = pointer ? getTerminalBufferPositionForMouseEvent(terminal, pointer) : null
  const link = position
    ? (findTerminalHttpLinkAtBufferPosition(terminal.buffer.active, position, terminal.cols) ??
      hoveredOscLinks.get(terminal) ??
      findTerminalForgeReferenceUrlAtBufferPosition(terminal, position))
    : undefined
  if (link) {
    contextMenuLinks.set(terminal, link)
  } else {
    contextMenuLinks.delete(terminal)
  }
}

/** The link the last right-click on this terminal landed on. */
export function readTerminalContextMenuLink(terminal: Terminal): string | null {
  return contextMenuLinks.get(terminal) ?? null
}
