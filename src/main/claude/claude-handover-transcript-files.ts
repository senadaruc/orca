import { randomUUID } from 'node:crypto'
import { readFile, rm, stat } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { writeSecureFile } from '../../shared/secure-file'
import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import {
  readPluginSessionTransferFile,
  writePluginSessionTransferFile
} from '../plugins/plugin-session-transfer-files'
import {
  rewriteClaudeHandoverTranscript,
  sanitizeClaudeHandoverTranscript
} from './claude-handover-transcript'

// Room to read past the cap before sanitising: the dropped lines are small.
const RAW_READ_SLACK_BYTES = 1024 * 1024

export type ClaudeHandoverExport =
  | { ok: true; path: string; bytes: number; sourceCwd: string; version: string | null }
  | { ok: false; reason: 'not_found' | 'too_large' | 'unreadable' }

/** Where this host keeps a Claude chat's transcript; null when it has none. */
export async function locateClaudeHandoverTranscript(input: {
  accountHomePath: string
  providerSessionId: string
  launchDirectory?: string
  signal?: AbortSignal
}): Promise<{ ok: true; path: string } | { ok: false; reason: 'not_found' | 'unreadable' }> {
  let source: string | null
  try {
    source = await resolveSessionFilePath(
      'claude',
      input.providerSessionId,
      {
        claudeProjectsDir: join(input.accountHomePath, 'projects'),
        ...(input.launchDirectory ? { cwd: input.launchDirectory } : {}),
        strictErrors: true
      },
      input.signal
    )
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  return source ? { ok: true, path: source } : { ok: false, reason: 'not_found' }
}

/** The most raw transcript an export reads before sanitising: the dropped lines are small. */
export function claudeHandoverRawReadLimit(maxBytes: number): number {
  return maxBytes + RAW_READ_SLACK_BYTES
}

/** A sanitised copy of a local Claude chat's transcript, written to the plugin's transfer folder. */
export async function exportClaudeHandoverTranscript(input: {
  accountHomePath: string
  providerSessionId: string
  launchDirectory?: string
  transferDirectory: string
  maxBytes: number
  signal?: AbortSignal
}): Promise<ClaudeHandoverExport> {
  const located = await locateClaudeHandoverTranscript(input)
  if (!located.ok) {
    return located
  }
  let raw: string
  try {
    if ((await stat(located.path)).size > claudeHandoverRawReadLimit(input.maxBytes)) {
      return { ok: false, reason: 'too_large' }
    }
    raw = await readFile(located.path, 'utf8')
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  return finishClaudeHandoverExport(raw, input)
}

/** Sanitises a raw transcript read on whichever host keeps it, into the plugin's transfer folder. */
export async function finishClaudeHandoverExport(
  raw: string,
  input: { launchDirectory?: string; transferDirectory: string; maxBytes: number }
): Promise<ClaudeHandoverExport> {
  const sanitized = sanitizeClaudeHandoverTranscript(raw)
  const sourceCwd = sanitized.cwd ?? input.launchDirectory
  if (!sanitized.text || !sourceCwd) {
    return { ok: false, reason: 'not_found' }
  }
  const bytes = Buffer.byteLength(sanitized.text, 'utf8')
  if (bytes > input.maxBytes) {
    return { ok: false, reason: 'too_large' }
  }
  const path = await writePluginSessionTransferFile(input.transferDirectory, sanitized.text)
  return { ok: true, path, bytes, sourceCwd, version: sanitized.version }
}

/**
 * Where Claude resumes a transcript in `cwd`: the account home's bucket for that folder. Joined
 * with the path flavour of `accountHomePath`, so a host derives it in its own syntax.
 */
export function claudeHandoverTranscriptDestination(
  accountHomePath: string,
  cwd: string,
  providerSessionId: string
): string {
  const flavour = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(accountHomePath) ? win32 : posix
  return flavour.join(
    accountHomePath,
    'projects',
    encodeClaudeProjectPath(cwd),
    `${providerSessionId}.jsonl`
  )
}

/**
 * A received transcript from the plugin's transfer folder, moved to `cwd` under a new session
 * id. Only the plugin's own folder is read; the caller writes it where the host decides.
 */
export async function rewriteReceivedClaudeTranscript(input: {
  transferDirectory: string
  transcriptPath: string
  sourceSessionId: string
  sourceCwd: string
  cwd: string
  maxBytes: number
}): Promise<{ providerSessionId: string; text: string }> {
  const raw = await readPluginSessionTransferFile(
    input.transferDirectory,
    input.transcriptPath,
    input.maxBytes
  )
  const providerSessionId = randomUUID()
  const text = rewriteClaudeHandoverTranscript(raw, {
    sourceSessionId: input.sourceSessionId,
    sessionId: providerSessionId,
    sourceCwd: input.sourceCwd,
    cwd: input.cwd
  })
  return { providerSessionId, text }
}

/**
 * Writes a received transcript where Claude resumes it in `cwd` on this machine: a new session
 * id, under the account home's bucket for that folder. Only the host picks the destination.
 */
export async function importClaudeHandoverTranscript(
  input: Parameters<typeof rewriteReceivedClaudeTranscript>[0] & { accountHomePath: string }
): Promise<{ providerSessionId: string; path: string }> {
  const { providerSessionId, text } = await rewriteReceivedClaudeTranscript(input)
  const path = claudeHandoverTranscriptDestination(
    input.accountHomePath,
    input.cwd,
    providerSessionId
  )
  writeSecureFile(path, text)
  return { providerSessionId, path }
}

export async function removeImportedClaudeTranscript(path: string): Promise<void> {
  await rm(path, { force: true })
}
