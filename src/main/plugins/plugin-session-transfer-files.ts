import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { writeSecureFile } from '../../shared/secure-file'
import { pluginDataDir } from './plugin-storage-store'

export class PluginSessionTransferPathError extends Error {}

/** The one folder a plugin's chat transcripts are written to and imported from. */
export function pluginSessionTransferDirectory(pluginsDataDir: string, pluginKey: string): string {
  return join(pluginDataDir(pluginsDataDir, pluginKey), 'session-transfers')
}

export async function ensurePluginSessionTransferDirectory(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  return realpath(directory)
}

/**
 * A regular file the plugin names, read only if its real path (every link followed) lies inside
 * its transfer folder. Refuses relative paths, `..`, links leading out, folders and anything over
 * `maxBytes`.
 */
export async function readPluginSessionTransferFile(
  directory: string,
  candidate: string,
  maxBytes: number
): Promise<string> {
  if (!isAbsolute(candidate)) {
    throw new PluginSessionTransferPathError('transcriptPath must be absolute')
  }
  let root: string
  let real: string
  try {
    root = await realpath(directory)
    real = await realpath(candidate)
  } catch {
    throw new PluginSessionTransferPathError('transcriptPath does not exist')
  }
  const inside = relative(root, real)
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new PluginSessionTransferPathError(
      'transcriptPath must lie inside sessions.transferDirectory'
    )
  }
  const file = await stat(real)
  if (!file.isFile()) {
    throw new PluginSessionTransferPathError('transcriptPath is not a regular file')
  }
  if (file.size > maxBytes) {
    throw new PluginSessionTransferPathError(`transcriptPath is over ${maxBytes} bytes`)
  }
  const text = await readFile(real, 'utf8')
  // The file may have grown between the size check and the read.
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new PluginSessionTransferPathError(`transcriptPath is over ${maxBytes} bytes`)
  }
  return text
}

/** A new owner-only file in the transfer folder; returns its path. */
export async function writePluginSessionTransferFile(
  directory: string,
  contents: string
): Promise<string> {
  const root = await ensurePluginSessionTransferDirectory(directory)
  const path = join(root, `${randomUUID()}.jsonl`)
  writeSecureFile(path, contents)
  return path
}
