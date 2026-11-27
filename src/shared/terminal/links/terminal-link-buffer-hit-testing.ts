import { buildTerminalHttpLogicalLines, hasHardWrappedRows } from './terminal-http-logical-lines'
import { extractTerminalHttpLinks } from './terminal-http-url-extraction'
import {
  extractTerminalForgeReferences,
  type ParsedTerminalForgeReference
} from './terminal-forge-reference-extraction'
import { dedupeLogicalLines } from './terminal-link-logical-line-deduplication'
import { rangeForParsedLinkOnRow } from './terminal-link-row-range'
import { extractTerminalFileLinkReadings, type ParsedTerminalFileLink } from './terminal-links'
import { terminalLogicalLinkHasOscLink } from './terminal-osc-link-cells'
import {
  buildHardWrappedPathLogicalLineCandidates,
  buildWrappedLogicalLine,
  rangeForParsedFileLink,
  type WrappedLogicalLine
} from './wrapped-terminal-link-ranges'
import type { TerminalLinkBuffer, TerminalLinkBufferRange } from './terminal-link-buffer'

/** 1-based buffer cell, matching xterm link ranges. */
export type TerminalLinkBufferPosition = { x: number; y: number }

export type TerminalFileLinkAtBufferPosition = ParsedTerminalFileLink & {
  logicalLine: WrappedLogicalLine
}

/** Http links shown on one row, read across soft and hard wraps; OSC 8 cells belong to xterm. */
export function findTerminalHttpLinksOnRow(
  buffer: TerminalLinkBuffer,
  bufferLineNumber: number
): { url: string; range: TerminalLinkBufferRange }[] {
  const links: { url: string; range: TerminalLinkBufferRange }[] = []
  for (const logicalLine of buildTerminalHttpLogicalLines(buffer, bufferLineNumber)) {
    for (const parsed of extractTerminalHttpLinks(logicalLine.text)) {
      const range = rangeForParsedFileLink(logicalLine, parsed.startIndex, parsed.endIndex)
      const rowRange = rangeForParsedLinkOnRow(
        logicalLine,
        parsed.startIndex,
        parsed.endIndex,
        bufferLineNumber
      )
      if (
        !range ||
        (hasHardWrappedRows(logicalLine) && range.start.y === range.end.y) ||
        !rowRange ||
        terminalLogicalLinkHasOscLink(buffer, logicalLine, parsed.startIndex, parsed.endIndex)
      ) {
        continue
      }
      links.push({ url: parsed.url, range: rowRange })
    }
  }
  return links
}

export function findTerminalHttpLinkAtBufferPosition(
  buffer: TerminalLinkBuffer,
  position: TerminalLinkBufferPosition,
  terminalColumns: number
): string | null {
  return (
    findTerminalHttpLinksOnRow(buffer, position.y).find(({ range }) =>
      rangeContainsBufferPosition(range, position, terminalColumns)
    )?.url ?? null
  )
}

/** Shorthand references (`!123`, `#123`) shown on one row, read across its soft wraps. */
export function findTerminalForgeReferencesOnRow(
  buffer: TerminalLinkBuffer,
  bufferLineNumber: number
): { reference: ParsedTerminalForgeReference; range: TerminalLinkBufferRange }[] {
  const logicalLine = buildWrappedLogicalLine(buffer, bufferLineNumber)
  if (!logicalLine) {
    return []
  }
  return extractTerminalForgeReferences(logicalLine.text).flatMap((reference) => {
    const range = rangeForParsedLinkOnRow(
      logicalLine,
      reference.startIndex,
      reference.endIndex,
      bufferLineNumber
    )
    return range &&
      !terminalLogicalLinkHasOscLink(buffer, logicalLine, reference.startIndex, reference.endIndex)
      ? [{ reference, range }]
      : []
  })
}

export function findTerminalForgeReferenceAtBufferPosition(
  buffer: TerminalLinkBuffer,
  position: TerminalLinkBufferPosition,
  terminalColumns: number
): ParsedTerminalForgeReference | null {
  return (
    findTerminalForgeReferencesOnRow(buffer, position.y).find(({ range }) =>
      rangeContainsBufferPosition(range, position, terminalColumns)
    )?.reference ?? null
  )
}

export function buildCandidateLogicalLinesForBufferPosition(
  buffer: TerminalLinkBuffer,
  bufferLineNumber: number
): WrappedLogicalLine[] {
  const hardWrappedCandidates = buildHardWrappedPathLogicalLineCandidates(buffer, bufferLineNumber)
  const softWrappedLogicalLine = buildWrappedLogicalLine(buffer, bufferLineNumber)
  const candidates = softWrappedLogicalLine
    ? [...hardWrappedCandidates, softWrappedLogicalLine]
    : hardWrappedCandidates
  return dedupeLogicalLines(candidates)
}

/** The readings covering the cell; a guess needs the host to find its file before anyone acts on it. */
export function findTerminalFileLinksAtBufferPosition(
  buffer: TerminalLinkBuffer,
  position: TerminalLinkBufferPosition,
  terminalColumns: number
): { links: TerminalFileLinkAtBufferPosition[]; guesses: TerminalFileLinkAtBufferPosition[] } {
  const links: TerminalFileLinkAtBufferPosition[] = []
  const guesses: TerminalFileLinkAtBufferPosition[] = []
  for (const logicalLine of buildCandidateLogicalLinesForBufferPosition(buffer, position.y)) {
    const readings = extractTerminalFileLinkReadings(logicalLine.text)
    const covering = (parsed: ParsedTerminalFileLink): boolean => {
      const range = rangeForParsedFileLink(logicalLine, parsed.startIndex, parsed.endIndex)
      return range !== null && rangeContainsBufferPosition(range, position, terminalColumns)
    }
    for (const parsed of readings.links.filter(covering)) {
      links.push({ ...parsed, logicalLine })
    }
    for (const parsed of readings.guesses.filter(covering)) {
      guesses.push({ ...parsed, logicalLine })
    }
  }
  return { links, guesses }
}

function rangeContainsBufferPosition(
  range: TerminalLinkBufferRange,
  position: TerminalLinkBufferPosition,
  terminalColumns: number
): boolean {
  const lower = range.start.y * terminalColumns + range.start.x
  const upper = range.end.y * terminalColumns + range.end.x
  const current = position.y * terminalColumns + position.x
  return lower <= current && current <= upper
}
