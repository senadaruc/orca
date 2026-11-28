import { randomUUID } from 'node:crypto'
import { readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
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

/** A sanitised copy of a local Claude chat's transcript, written to the plugin's transfer folder. */
export async function exportClaudeHandoverTranscript(input: {
  accountHomePath: string
  providerSessionId: string
  launchDirectory?: string
  transferDirectory: string
  maxBytes: number
  signal?: AbortSignal
}): Promise<ClaudeHandoverExport> {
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
  if (!source) {
    return { ok: false, reason: 'not_found' }
  }
  let raw: string
  try {
    if ((await stat(source)).size > input.maxBytes + RAW_READ_SLACK_BYTES) {
      return { ok: false, reason: 'too_large' }
    }
    raw = await readFile(source, 'utf8')
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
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
 * Writes a received transcript where Claude resumes it in `cwd`: a new session id, under the
 * account home's bucket for that folder. Only the host picks the destination.
 */
export async function importClaudeHandoverTranscript(input: {
  transferDirectory: string
  transcriptPath: string
  sourceSessionId: string
  sourceCwd: string
  accountHomePath: string
  cwd: string
  maxBytes: number
}): Promise<{ providerSessionId: string; path: string }> {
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
  const path = join(
    input.accountHomePath,
    'projects',
    encodeClaudeProjectPath(input.cwd),
    `${providerSessionId}.jsonl`
  )
  writeSecureFile(path, text)
  return { providerSessionId, path }
}

export async function removeImportedClaudeTranscript(path: string): Promise<void> {
  await rm(path, { force: true })
}
