import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'

// Why: these name the sender's Claude account and organisation, and what the chat cost them.
const ACCOUNT_LINE_TYPES: ReadonlySet<string> = new Set(['session-owner', 'cost-state'])
const ACCOUNT_KEYS = ['accountUuid', 'organizationUuid'] as const
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
const PATH_CHAR = 'A-Za-z0-9._-'

export class ClaudeHandoverTranscriptError extends Error {}

type TranscriptLine = { text: string; entry: Record<string, unknown> }

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseLine(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return isJsonObject(value) ? value : null
  } catch {
    return null
  }
}

/** The line as it travels: account lines dropped, account keys taken off any other line. */
function travellingLine(line: TranscriptLine): string | null {
  if (typeof line.entry.type === 'string' && ACCOUNT_LINE_TYPES.has(line.entry.type)) {
    return null
  }
  if (!ACCOUNT_KEYS.some((key) => key in line.entry)) {
    return line.text
  }
  const kept = { ...line.entry }
  for (const key of ACCOUNT_KEYS) {
    delete kept[key]
  }
  return JSON.stringify(kept)
}

/**
 * A Claude transcript fit to hand to someone else: every line that names the account, its
 * organisation or its spend is gone, the rest kept as written. A line that does not parse is
 * dropped too: the copy may catch Claude mid-write.
 */
export function sanitizeClaudeHandoverTranscript(raw: string): {
  text: string
  cwd: string | null
  version: string | null
} {
  const kept: string[] = []
  let cwd: string | null = null
  let version: string | null = null
  for (const text of raw.split('\n').map((line) => line.trim())) {
    const entry = text ? parseLine(text) : null
    const travelling = entry ? travellingLine({ text, entry }) : null
    if (!entry || travelling === null) {
      continue
    }
    cwd ??= typeof entry.cwd === 'string' && entry.cwd ? entry.cwd : null
    version = typeof entry.version === 'string' && entry.version ? entry.version : version
    kept.push(travelling)
  }
  return { text: kept.length > 0 ? `${kept.join('\n')}\n` : '', cwd, version }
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
 * and the auto-memory folder named after the new one. Every line must be a JSON object; account
 * lines are dropped again in case the sender's Orca kept them.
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
  const lines: string[] = []
  let number = 0
  for (const text of raw.split('\n').map((line) => line.trim())) {
    number += 1
    if (!text) {
      continue
    }
    const entry = parseLine(text)
    if (!entry) {
      throw new ClaudeHandoverTranscriptError(`line ${number} is not a JSON object`)
    }
    const travelling = travellingLine({ text, entry })
    if (travelling === null) {
      continue
    }
    const moved = travelling
      .replace(sessionPattern, move.sessionId)
      .replace(cwdPattern, () => cwdReplacement)
      .replace(memoryPattern, (_match, prefix: string) => `${prefix}${memorySlug}`)
    if (!parseLine(moved)) {
      throw new ClaudeHandoverTranscriptError(`line ${number} did not survive the move`)
    }
    lines.push(moved)
  }
  if (lines.length === 0) {
    throw new ClaudeHandoverTranscriptError('the transcript holds no conversation')
  }
  return `${lines.join('\n')}\n`
}
