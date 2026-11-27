import { extractTerminalHttpLinks } from './terminal-http-url-extraction'

/** `!123` (GitLab merge request) or `#123` (issue, or a GitHub pull request). */
export type TerminalForgeReferenceSigil = '!' | '#'

export type ParsedTerminalForgeReference = {
  sigil: TerminalForgeReferenceSigil
  number: number
  startIndex: number
  endIndex: number
}

// Box-drawing and ASCII table borders count as separators so `│ !2935 │` cells match.
const TABLE_BORDERS = '│┃║|'
const LEADING_BOUNDARIES = `([{,;:${TABLE_BORDERS}`
const TRAILING_BOUNDARIES = `)]},.;:!?${TABLE_BORDERS}`
const REFERENCE_PATTERN = /[!#][1-9]\d{0,6}/g

function isBoundary(char: string | undefined, allowed: string): boolean {
  return char === undefined || /\s/.test(char) || allowed.includes(char)
}

export function extractTerminalForgeReferences(lineText: string): ParsedTerminalForgeReference[] {
  if (!lineText.includes('!') && !lineText.includes('#')) {
    return []
  }
  const references: ParsedTerminalForgeReference[] = []
  for (const match of lineText.matchAll(REFERENCE_PATTERN)) {
    const startIndex = match.index
    const endIndex = startIndex + match[0].length
    if (
      !isBoundary(lineText[startIndex - 1], LEADING_BOUNDARIES) ||
      !isBoundary(lineText[endIndex], TRAILING_BOUNDARIES)
    ) {
      continue
    }
    references.push({
      sigil: match[0][0] === '!' ? '!' : '#',
      number: Number(match[0].slice(1)),
      startIndex,
      endIndex
    })
  }
  if (references.length === 0 || !lineText.includes('://')) {
    return references
  }
  // A URL's own fragment or query belongs to the URL link, never to a shorthand reference.
  const urls = extractTerminalHttpLinks(lineText)
  return references.filter(
    (reference) =>
      !urls.some(
        (url) => reference.startIndex < url.endIndex && url.startIndex < reference.endIndex
      )
  )
}
