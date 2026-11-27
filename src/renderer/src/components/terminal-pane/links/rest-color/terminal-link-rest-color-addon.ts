import type {
  IBuffer,
  IBufferCell,
  IBufferLine,
  IDisposable,
  IMarker,
  ITerminalAddon,
  ITheme,
  Terminal
} from '@xterm/xterm'
import { findTerminalHttpLinksOnRow } from '../../../../../../shared/terminal/links/terminal-link-buffer-hit-testing'
import { terminalCellHasOscLink } from '../../../../../../shared/terminal/links/terminal-osc-link-cells'
import { parseCssRgbColor } from '../../../../../../shared/terminal-themes/terminal-title-contrast'
import { findTerminalForgeReferenceLinksOnRow } from '../forge-references/terminal-forge-reference-link-provider'
import type { TerminalForgeReferenceTarget } from '../forge-references/terminal-forge-reference-target'

// Coalesces streamed output into at most one viewport scan per interval.
const SCAN_INTERVAL_MS = 120
// xterm's own ANSI blue when a theme leaves it unset.
const XTERM_DEFAULT_BLUE = '#3465a4'

type Segment = { x: number; width: number; text: string }
// Disposing the marker disposes the decorations xterm attached to it.
type DecoratedRow = { marker: IMarker; segments: Segment[]; key: string }

/** The theme's ANSI blue as `#rrggbb`, the only form xterm decorations accept. */
export function resolveTerminalLinkRestColor(theme: ITheme | undefined): string | null {
  const color = parseCssRgbColor(theme?.blue ?? XTERM_DEFAULT_BLUE)
  return color
    ? `#${[color.r, color.g, color.b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
    : null
}

/** Draws links Orca opens on click (http, OSC 8, resolvable forge references) in the theme's
 *  ANSI blue while at rest. Only the viewport is decorated; cells a program coloured keep it. */
export class TerminalLinkRestColorAddon implements ITerminalAddon {
  private terminal: Terminal | null = null
  private listeners: IDisposable[] = []
  private rows: DecoratedRow[] = []
  private scanTimer: ReturnType<typeof setTimeout> | null = null
  private lastViewportSignature = ''

  constructor(
    private readonly resolveForgeTarget: (() => TerminalForgeReferenceTarget | null) | null
  ) {}

  activate(terminal: Terminal): void {
    this.terminal = terminal
    this.listeners = [
      // Renders cover output, scrolling, theme changes and a hidden pane becoming visible.
      terminal.onRender(() => this.scheduleScan()),
      // Why: drop marks on rewritten cells before the next frame paints them in link colour.
      terminal.onWriteParsed(() => this.dropStaleRows()),
      terminal.onResize(() => this.clear()),
      // Decorations index absolute lines, so normal-buffer marks would paint over the alt screen.
      terminal.buffer.onBufferChange(() => this.clear())
    ]
  }

  dispose(): void {
    if (this.scanTimer !== null) {
      clearTimeout(this.scanTimer)
      this.scanTimer = null
    }
    this.clear()
    for (const listener of this.listeners) {
      listener.dispose()
    }
    this.listeners = []
    this.terminal = null
  }

  private scheduleScan(): void {
    if (this.scanTimer !== null || !this.terminal) {
      return
    }
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null
      this.scan()
    }, SCAN_INTERVAL_MS)
  }

  private scan(): void {
    const terminal = this.terminal
    if (!terminal) {
      return
    }
    const buffer = terminal.buffer.active
    const color = resolveTerminalLinkRestColor(terminal.options.theme)
    const target = this.resolveForgeTarget?.() ?? null
    const top = buffer.viewportY
    const bottom = Math.min(top + terminal.rows, buffer.length)
    const signature = viewportSignature(buffer, top, bottom, terminal.cols, color, target)
    if (signature === this.lastViewportSignature) {
      return
    }
    if (!color) {
      this.clear()
      this.lastViewportSignature = signature
      return
    }
    this.lastViewportSignature = signature

    const cell = buffer.getNullCell()
    const desired = new Map<number, Segment[]>()
    for (let y = top; y < bottom; y++) {
      const segments = findRestColorSegments(buffer, y, target, cell)
      if (segments.length > 0) {
        desired.set(y, segments)
      }
    }

    const kept: DecoratedRow[] = []
    for (const row of this.rows) {
      const segments = row.marker.isDisposed ? undefined : desired.get(row.marker.line)
      if (segments && rowKey(segments, color) === row.key) {
        kept.push(row)
        desired.delete(row.marker.line)
      } else {
        disposeRow(row)
      }
    }
    for (const [y, segments] of desired) {
      const row = decorateRow(terminal, buffer, y, segments, color)
      if (row) {
        kept.push(row)
      }
    }
    this.rows = kept
  }

  private dropStaleRows(): void {
    const terminal = this.terminal
    if (!terminal || this.rows.length === 0) {
      return
    }
    const buffer = terminal.buffer.active
    const cell = buffer.getNullCell()
    const before = this.rows.length
    this.rows = this.rows.filter((row) => {
      const line = row.marker.isDisposed ? undefined : buffer.getLine(row.marker.line)
      if (line && row.segments.every((segment) => segmentStillValid(line, segment, cell))) {
        return true
      }
      disposeRow(row)
      return false
    })
    if (this.rows.length !== before) {
      // Attribute-only rewrites keep the viewport text, so force the next scan to run.
      this.lastViewportSignature = ''
    }
  }

  private clear(): void {
    for (const row of this.rows) {
      disposeRow(row)
    }
    this.rows = []
    this.lastViewportSignature = ''
  }
}

function viewportSignature(
  buffer: IBuffer,
  top: number,
  bottom: number,
  cols: number,
  color: string | null,
  target: TerminalForgeReferenceTarget | null
): string {
  // One row of context each side: wrapped links read across the viewport edge.
  const parts = [
    buffer.type,
    String(top),
    String(cols),
    color ?? '',
    target ? `${target.provider}:${target.webBaseUrl}` : ''
  ]
  for (let y = Math.max(0, top - 1); y < Math.min(bottom + 1, buffer.length); y++) {
    parts.push(buffer.getLine(y)?.translateToString(false) ?? '')
  }
  return parts.join('\n')
}

function findRestColorSegments(
  buffer: IBuffer,
  y: number,
  target: TerminalForgeReferenceTarget | null,
  cell: IBufferCell
): Segment[] {
  const line = buffer.getLine(y)
  if (!line) {
    return []
  }
  const bufferLineNumber = y + 1
  const intervals = [
    ...findTerminalHttpLinksOnRow(buffer, bufferLineNumber),
    ...(target ? findTerminalForgeReferenceLinksOnRow(buffer, bufferLineNumber, target) : [])
  ].map(({ range }) => ({ start: range.start.x - 1, end: range.end.x }))
  intervals.push(...findOscLinkRuns(line, cell))
  return mergeIntervals(intervals).flatMap(({ start, end }) =>
    cellsKeepDefaultColor(line, start, end, cell)
      ? [{ x: start, width: end - start, text: line.translateToString(false, start, end) }]
      : []
  )
}

function findOscLinkRuns(line: IBufferLine, cell: IBufferCell): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  let runStart = -1
  for (let x = 0; x <= line.length; x++) {
    const linked = x < line.length && terminalCellHasOscLink(line.getCell(x, cell))
    if (linked && runStart === -1) {
      runStart = x
    } else if (!linked && runStart !== -1) {
      runs.push({ start: runStart, end: x })
      runStart = -1
    }
  }
  return runs
}

function mergeIntervals(
  intervals: { start: number; end: number }[]
): { start: number; end: number }[] {
  const sorted = intervals.filter(({ start, end }) => end > start).sort((a, b) => a.start - b.start)
  const merged: { start: number; end: number }[] = []
  for (const interval of sorted) {
    const last = merged.at(-1)
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end)
    } else {
      merged.push({ ...interval })
    }
  }
  return merged
}

// Why: a program's own colour (or inverse video) carries meaning; never override it.
function cellsKeepDefaultColor(
  line: IBufferLine,
  start: number,
  end: number,
  cell: IBufferCell
): boolean {
  for (let x = start; x < end; x++) {
    const current = line.getCell(x, cell)
    if (!current || !current.isFgDefault() || current.isInverse()) {
      return false
    }
  }
  return true
}

function segmentStillValid(line: IBufferLine, segment: Segment, cell: IBufferCell): boolean {
  const end = segment.x + segment.width
  return (
    line.translateToString(false, segment.x, end) === segment.text &&
    cellsKeepDefaultColor(line, segment.x, end, cell)
  )
}

function rowKey(segments: Segment[], color: string): string {
  return `${color}|${segments.map(({ x, width, text }) => `${x}:${width}:${text}`).join('|')}`
}

function decorateRow(
  terminal: Terminal,
  buffer: IBuffer,
  y: number,
  segments: Segment[],
  color: string
): DecoratedRow | null {
  const marker = terminal.registerMarker(y - (buffer.baseY + buffer.cursorY))
  if (!marker || marker.isDisposed) {
    return null
  }
  for (const segment of segments) {
    terminal.registerDecoration({
      marker,
      x: segment.x,
      width: segment.width,
      foregroundColor: color,
      layer: 'bottom'
    })
  }
  return { marker, segments, key: rowKey(segments, color) }
}

function disposeRow(row: DecoratedRow): void {
  row.marker.dispose()
}
