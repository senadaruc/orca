import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import {
  travellingClaudeTranscriptLines,
  type ClaudeTranscriptEntry
} from './claude-handover-transcript-lines'

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
const PATH_CHAR = 'A-Za-z0-9._-'

export class ClaudeHandoverTranscriptError extends Error {}

type TranscriptLine = { text: string; entry: ClaudeTranscriptEntry }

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
function parseTranscript(raw: string, strict: boolean): TranscriptLine[] {
  const lines: TranscriptLine[] = []
  let number = 0
  for (const text of raw.split('\n').map((line) => line.trim())) {
    number += 1
    const entry = text ? parseLine(text) : null
    if (entry) {
      lines.push({ text, entry })
    } else if (text && strict) {
      throw new ClaudeHandoverTranscriptError(`line ${number} is not a JSON object`)
    }
  }
  return lines
}

/**
 * A Claude transcript fit to hand to someone else: only the conversation travels (see
 * `travellingClaudeTranscriptLines`), never the account, its spend or the session's set-up. A
 * line that does not parse is dropped too: the copy may catch Claude mid-write.
 */
export function sanitizeClaudeHandoverTranscript(raw: string): {
  text: string
  cwd: string | null
  version: string | null
} {
  const kept = travellingClaudeTranscriptLines(parseTranscript(raw, false))
  let cwd: string | null = null
  let version: string | null = null
  for (const { entry } of kept) {
    cwd ??= typeof entry.cwd === 'string' && entry.cwd ? entry.cwd : null
    version = typeof entry.version === 'string' && entry.version ? entry.version : version
  }
  return {
    text: kept.length > 0 ? `${kept.map((line) => line.text).join('\n')}\n` : '',
    cwd,
    version
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `text` as it reads inside a JSON string. */
function jsonStringBody(text: string): string {
  return JSON.stringify(text).slice(1, -1)
}

function isFilesystemRoot(path: string): boolean {
  return /^(\/+|[A-Za-z]:[\\/]*)$/.test(path)
}

/** One occurrence of `literal` standing alone: not part of a longer name or path segment. */
function standalone(literal: string, nameChars: string): RegExp {
  return new RegExp(`(?<![${nameChars}])${escapeRegExp(literal)}(?![${nameChars}])`, 'g')
}

/**
 * A received transcript moved to its new home: the session id replaced by the new one, the
 * sender's working folder by the receiver's (so the resumed agent edits the receiver's files),
 * and the auto-memory folder named after the new one. Every line must be a JSON object; only the
 * conversation is kept, as on export.
 */
export function rewriteClaudeHandoverTranscript(
  raw: string,
  move: { sourceSessionId: string; sessionId: string; sourceCwd: string; cwd: string }
): string {
  if (!SESSION_ID.test(move.sourceSessionId) || !SESSION_ID.test(move.sessionId)) {
    throw new ClaudeHandoverTranscriptError('session ids must be letters, digits, - or _')
  }
  if (isFilesystemRoot(move.sourceCwd) || isFilesystemRoot(move.cwd)) {
    throw new ClaudeHandoverTranscriptError('a working folder cannot be a filesystem root')
  }
  const sessionPattern = standalone(move.sourceSessionId, 'A-Za-z0-9_-')
  const cwdPattern = standalone(jsonStringBody(move.sourceCwd), PATH_CHAR)
  const cwdReplacement = jsonStringBody(move.cwd)
  // `projects/<slug>/memory` with either separator as JSON spells it.
  const memoryPattern = new RegExp(
    `(projects(?:/|\\\\\\\\))${escapeRegExp(encodeClaudeProjectPath(move.sourceCwd))}(?=(?:/|\\\\\\\\)memory(?![${PATH_CHAR}]))`,
    'g'
  )
  const memorySlug = encodeClaudeProjectPath(move.cwd)
  // Untrusted: it comes from another person, so it is filtered again however it was made.
  const lines = travellingClaudeTranscriptLines(parseTranscript(raw, true)).map(({ text }) => {
    const moved = text
      .replace(sessionPattern, move.sessionId)
      .replace(cwdPattern, () => cwdReplacement)
      .replace(memoryPattern, (_match, prefix: string) => `${prefix}${memorySlug}`)
    if (!parseLine(moved)) {
      throw new ClaudeHandoverTranscriptError('a line did not survive the move')
    }
    return moved
  })
  if (lines.length === 0) {
    throw new ClaudeHandoverTranscriptError('the transcript holds no conversation')
  }
  return `${lines.join('\n')}\n`
}
