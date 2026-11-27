import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import {
  findTerminalForgeReferenceAtBufferPosition,
  findTerminalForgeReferencesOnRow,
  type TerminalLinkBufferPosition
} from '../../../../../../shared/terminal/links/terminal-link-buffer-hit-testing'
import {
  buildTerminalForgeReferenceUrl,
  type TerminalForgeReferenceTarget
} from './terminal-forge-reference-target'

type ForgeReferenceTargetResolver = () => TerminalForgeReferenceTarget | null

// Lets the right-click menu resolve a reference with the same per-pane target as hover.
const targetResolvers = new WeakMap<Terminal, ForgeReferenceTargetResolver>()

/** Links `!123` / `#123` to the workspace forge; the link text is the resolved URL, so the
 *  handlers open it exactly like a plain http link. */
export function createTerminalForgeReferenceLinkProvider(
  terminal: Terminal,
  resolveTarget: ForgeReferenceTargetResolver,
  handlers: Pick<ILink, 'activate' | 'hover' | 'leave'>
): ILinkProvider {
  targetResolvers.set(terminal, resolveTarget)
  return {
    provideLinks(bufferLineNumber, callback) {
      const target = resolveTarget()
      if (!target) {
        callback(undefined)
        return
      }
      const links = findTerminalForgeReferencesOnRow(
        terminal.buffer.active,
        bufferLineNumber
      ).flatMap(({ reference, range }): ILink[] => {
        const url = buildTerminalForgeReferenceUrl(target, reference)
        return url ? [{ text: url, range, ...handlers }] : []
      })
      callback(links.length > 0 ? links : undefined)
    }
  }
}

export function findTerminalForgeReferenceUrlAtBufferPosition(
  terminal: Terminal,
  position: TerminalLinkBufferPosition
): string | null {
  const target = targetResolvers.get(terminal)?.()
  const reference = target
    ? findTerminalForgeReferenceAtBufferPosition(terminal.buffer.active, position, terminal.cols)
    : null
  return target && reference ? buildTerminalForgeReferenceUrl(target, reference) : null
}
