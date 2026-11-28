import { posix, win32 } from 'node:path'
import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import {
  travellingClaudeTranscriptEntries,
  type ClaudeTranscriptEntry
} from './claude-handover-transcript-lines'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PATH_CHAR = 'A-Za-z0-9._-'
/** Far above what 25 MiB of real Claude lines holds; bounds the work a crafted file can ask. */
export const CLAUDE_HANDOVER_TRANSCRIPT_MAX_LINES = 500_000
const MAX_DEPTH = 256

export class ClaudeHandoverTranscriptError extends Error {}

function isJsonObject(value: unknown): value is ClaudeTranscriptEntry {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseLine(text: string): ClaudeTranscriptEntry | null {
  try {
    const value: unknown = JSON.parse(text)
    return isJsonObject(value) ? value : null
  } catch {
    return null
  }
}

/** Every line as a JSON object; `strict` refuses one that is not, else it is skipped. */
function parseTranscript(raw: string, strict: boolean): ClaudeTranscriptEntry[] {
  const entries: ClaudeTranscriptEntry[] = []
  let number = 0
  for (const text of raw.split('\n').map((line) => line.trim())) {
    number += 1
    if (strict && number > CLAUDE_HANDOVER_TRANSCRIPT_MAX_LINES) {
      throw new ClaudeHandoverTranscriptError(`over ${CLAUDE_HANDOVER_TRANSCRIPT_MAX_LINES} lines`)
    }
    const entry = text ? parseLine(text) : null
    if (entry) {
      entries.push(entry)
    } else if (text && strict) {
      throw new ClaudeHandoverTranscriptError(`line ${number} is not a JSON object`)
    }
  }
  return entries
}

/** One JSON line per entry: duplicate keys collapse to the value every check saw. */
function transcriptText(entries: readonly ClaudeTranscriptEntry[]): string {
  return entries.length > 0 ? `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n` : ''
}

/**
 * A Claude transcript fit to hand to someone else: only the conversation travels (see
 * `travellingClaudeTranscriptEntries`), never the account, its spend or the session's set-up.
 * A line that does not parse is dropped too: the copy may catch Claude mid-write.
 */
export function sanitizeClaudeHandoverTranscript(raw: string): {
  text: string
  cwd: string | null
  version: string | null
} {
  const kept = travellingClaudeTranscriptEntries(parseTranscript(raw, false))
  let cwd: string | null = null
  let version: string | null = null
  for (const entry of kept) {
    cwd ??= typeof entry.cwd === 'string' && entry.cwd ? entry.cwd : null
    version = typeof entry.version === 'string' && entry.version ? entry.version : version
  }
  return { text: transcriptText(kept), cwd, version }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** An absolute, normalised folder at least two names deep, so a replace hits only that folder. */
function isMovableFolder(path: string): boolean {
  const flavour = /^[A-Za-z]:\\/.test(path) ? win32 : posix
  return (
    flavour.isAbsolute(path) &&
    flavour.normalize(path) === path &&
    !path.endsWith(flavour.sep) &&
    path.split(flavour.sep).filter(Boolean).length >= (flavour === win32 ? 3 : 2)
  )
}

/** One occurrence of `literal` standing alone: not part of a longer name or path segment. */
function standalone(literal: string, nameChars: string): RegExp {
  return new RegExp(`(?<![${nameChars}])${escapeRegExp(literal)}(?![${nameChars}])`, 'g')
}

/** `entry` with `move` applied to every string value at any depth; keys are never touched. */
function mapStrings(value: unknown, move: (text: string) => string, depth = 0): unknown {
  if (depth > MAX_DEPTH) {
    throw new ClaudeHandoverTranscriptError(`a line nests deeper than ${MAX_DEPTH}`)
  }
  if (typeof value === 'string') {
    return move(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapStrings(item, move, depth + 1))
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapStrings(item, move, depth + 1)])
    )
  }
  return value
}

/**
 * A received transcript moved to its new home: the session id replaced by the new one, the
 * sender's working folder by the receiver's (so the resumed agent edits the receiver's files),
 * and the auto-memory folder named after the new one. Every line must be a JSON object. Only
 * string values change, never keys, and the conversation filter runs on the moved lines, so
 * nothing the move produces escapes it.
 */
export function rewriteClaudeHandoverTranscript(
  raw: string,
  move: { sourceSessionId: string; sessionId: string; sourceCwd: string; cwd: string }
): string {
  if (!UUID.test(move.sourceSessionId) || !UUID.test(move.sessionId)) {
    throw new ClaudeHandoverTranscriptError('session ids must be UUIDs')
  }
  if (!isMovableFolder(move.sourceCwd) || !isMovableFolder(move.cwd)) {
    throw new ClaudeHandoverTranscriptError(
      'working folders must be absolute, normalised and at least two folders deep'
    )
  }
  const sessionPattern = standalone(move.sourceSessionId, 'A-Za-z0-9_-')
  const cwdPattern = standalone(move.sourceCwd, PATH_CHAR)
  // `projects/<slug>/memory` with either separator.
  const memoryPattern = new RegExp(
    `(projects[/\\\\])${escapeRegExp(encodeClaudeProjectPath(move.sourceCwd))}(?=[/\\\\]memory(?![${PATH_CHAR}]))`,
    'g'
  )
  const memorySlug = encodeClaudeProjectPath(move.cwd)
  const moveText = (text: string) =>
    text
      .replace(sessionPattern, move.sessionId)
      .replace(cwdPattern, () => move.cwd)
      .replace(memoryPattern, (_match, prefix: string) => `${prefix}${memorySlug}`)
  const moved = parseTranscript(raw, true).map((entry) => {
    const result = mapStrings(entry, moveText)
    return isJsonObject(result) ? result : entry
  })
  // Untrusted: it comes from another person, so it is filtered again however it was made.
  const kept = travellingClaudeTranscriptEntries(moved)
  if (kept.length === 0) {
    throw new ClaudeHandoverTranscriptError('the transcript holds no conversation')
  }
  return transcriptText(kept)
}
