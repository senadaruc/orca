import { mkdir, open, readFile, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeSecureFile } from '../../shared/secure-file'
import { HANDOVER_TRANSCRIPT_CHUNK_BYTES } from '../../shared/rpc-contract/handover-params'

export class ClaudeHandoverChunkError extends Error {}

const partialPath = (destination: string) => `${destination}.partial`

/** Up to `length` bytes of the file from `offset`, and the file's size now. */
export async function readClaudeTranscriptChunk(
  path: string,
  offset: number,
  length: number
): Promise<{ size: number; bytes: Buffer }> {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const want = Math.max(0, Math.min(length, HANDOVER_TRANSCRIPT_CHUNK_BYTES, size - offset))
    const bytes = Buffer.alloc(want)
    const { bytesRead } = want > 0 ? await handle.read(bytes, 0, want, offset) : { bytesRead: 0 }
    return { size, bytes: bytes.subarray(0, bytesRead) }
  } finally {
    await handle.close()
  }
}

/**
 * Appends one chunk of a received transcript at `offset` of its staging file beside
 * `destination`; the first chunk creates it (refusing one that exists) and each later one must
 * start where the file ends. The final chunk moves the whole file to `destination`, owner-only,
 * and never over an existing transcript.
 */
export async function writeClaudeTranscriptChunk(input: {
  destination: string
  offset: number
  bytes: Buffer
  final: boolean
  maxBytes: number
}): Promise<{ size: number }> {
  const partial = partialPath(input.destination)
  if (input.offset + input.bytes.length > input.maxBytes) {
    await rm(partial, { force: true })
    throw new ClaudeHandoverChunkError(`the transcript is over ${input.maxBytes} bytes`)
  }
  if (
    await stat(input.destination).then(
      () => true,
      () => false
    )
  ) {
    throw new ClaudeHandoverChunkError('a transcript with this session id already exists')
  }
  if (input.offset === 0) {
    await mkdir(dirname(partial), { recursive: true, mode: 0o700 })
  } else {
    const current = await stat(partial).catch(() => null)
    if (current?.size !== input.offset) {
      throw new ClaudeHandoverChunkError('the chunk does not continue the staged transcript')
    }
  }
  const handle = await open(partial, input.offset === 0 ? 'wx' : 'a', 0o600)
  try {
    await handle.write(input.bytes)
  } finally {
    await handle.close()
  }
  const size = input.offset + input.bytes.length
  if (input.final) {
    writeSecureFile(input.destination, await readFile(partial, 'utf8'))
    await rm(partial, { force: true })
  }
  return { size }
}

/** Removes a received transcript and its staging file, wherever the import stopped. */
export async function discardClaudeTranscript(destination: string): Promise<void> {
  await Promise.all([
    rm(destination, { force: true }),
    rm(partialPath(destination), { force: true })
  ])
}
