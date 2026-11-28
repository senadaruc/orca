import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  discardClaudeTranscript,
  readClaudeTranscriptChunk,
  writeClaudeTranscriptChunk
} from './claude-handover-transcript-chunks'
import { claudeHandoverTranscriptDestination } from './claude-handover-transcript-files'

const ID = '0f1e2d3c-4b5a-4968-8776-655443322110'
let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-handover-chunks-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('claudeHandoverTranscriptDestination', () => {
  it('names the bucket Claude resumes the folder from, in the home path syntax', () => {
    expect(claudeHandoverTranscriptDestination('/home/dev/.claude', '/home/dev/src/app', ID)).toBe(
      `/home/dev/.claude/projects/-home-dev-src-app/${ID}.jsonl`
    )
    expect(
      claudeHandoverTranscriptDestination('C:\\Users\\dev\\.claude', 'C:\\src\\my app', ID)
    ).toBe(`C:\\Users\\dev\\.claude\\projects\\C--src-my-app\\${ID}.jsonl`)
  })
})

describe('writeClaudeTranscriptChunk', () => {
  const destination = () => join(root, 'projects', '-src-app', `${ID}.jsonl`)

  it('assembles chunks in order and moves the whole file into place, owner-only', async () => {
    await writeClaudeTranscriptChunk({
      destination: destination(),
      offset: 0,
      bytes: Buffer.from('{"a":1}\n'),
      final: false,
      maxBytes: 100
    })
    await writeClaudeTranscriptChunk({
      destination: destination(),
      offset: 8,
      bytes: Buffer.from('{"b":2}\n'),
      final: true,
      maxBytes: 100
    })
    expect(await readFile(destination(), 'utf8')).toBe('{"a":1}\n{"b":2}\n')
    expect(await stat(`${destination()}.partial`).catch(() => null)).toBeNull()
    if (process.platform !== 'win32') {
      expect((await stat(destination())).mode & 0o777).toBe(0o600)
    }
    const read = await readClaudeTranscriptChunk(destination(), 8, 1024)
    expect(read).toEqual({ size: 16, bytes: Buffer.from('{"b":2}\n') })
  })

  it('refuses a chunk that does not continue the staged file, or one past the cap', async () => {
    const base = { destination: destination(), final: false, maxBytes: 10 }
    await writeClaudeTranscriptChunk({ ...base, offset: 0, bytes: Buffer.from('abcd') })
    await expect(
      writeClaudeTranscriptChunk({ ...base, offset: 2, bytes: Buffer.from('ef') })
    ).rejects.toThrow('does not continue')
    await expect(
      writeClaudeTranscriptChunk({ ...base, offset: 4, bytes: Buffer.from('efghijk') })
    ).rejects.toThrow('over 10 bytes')
    expect(await stat(`${destination()}.partial`).catch(() => null)).toBeNull()
  })

  it('never replaces an existing transcript, and discard removes what arrived', async () => {
    await writeClaudeTranscriptChunk({
      destination: destination(),
      offset: 0,
      bytes: Buffer.from('x'),
      final: true,
      maxBytes: 10
    })
    await expect(
      writeClaudeTranscriptChunk({
        destination: destination(),
        offset: 0,
        bytes: Buffer.from('y'),
        final: true,
        maxBytes: 10
      })
    ).rejects.toThrow('already exists')
    await writeFile(`${destination()}.partial`, 'z')
    await discardClaudeTranscript(destination())
    expect(await stat(destination()).catch(() => null)).toBeNull()
    expect(await stat(`${destination()}.partial`).catch(() => null)).toBeNull()
  })
})
