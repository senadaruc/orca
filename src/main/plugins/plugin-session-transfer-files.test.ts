import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PluginSessionTransferPathError,
  readPluginSessionTransferFile
} from './plugin-session-transfer-files'

let root: string
let transfers: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-session-transfer-'))
  transfers = join(root, 'plugin', 'session-transfers')
  await mkdir(transfers, { recursive: true })
  await writeFile(join(transfers, 'ok.jsonl'), '{"type":"user"}\n')
  await writeFile(join(root, 'secret.jsonl'), '{"type":"secret"}\n')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('readPluginSessionTransferFile', () => {
  it('reads a file inside the transfer folder', async () => {
    await expect(
      readPluginSessionTransferFile(transfers, join(transfers, 'ok.jsonl'), 1024)
    ).resolves.toBe('{"type":"user"}\n')
  })

  it.each([
    ['a path climbing out with ..', () => join(transfers, '..', '..', 'secret.jsonl')],
    ['a path outside the folder', () => join(root, 'secret.jsonl')],
    ['a relative path', () => 'ok.jsonl'],
    ['the folder itself', () => transfers]
  ])('refuses %s', async (_name, path) => {
    await expect(readPluginSessionTransferFile(transfers, path(), 1024)).rejects.toThrow(
      PluginSessionTransferPathError
    )
  })

  it('refuses a folder inside it', async () => {
    await mkdir(join(transfers, 'nested'))
    await expect(
      readPluginSessionTransferFile(transfers, join(transfers, 'nested'), 1024)
    ).rejects.toThrow(PluginSessionTransferPathError)
  })

  it('refuses a file over the limit', async () => {
    await expect(
      readPluginSessionTransferFile(transfers, join(transfers, 'ok.jsonl'), 4)
    ).rejects.toThrow(PluginSessionTransferPathError)
  })

  it.skipIf(process.platform === 'win32')('refuses a link that leads out', async () => {
    await symlink(join(root, 'secret.jsonl'), join(transfers, 'link.jsonl'))
    await expect(
      readPluginSessionTransferFile(transfers, join(transfers, 'link.jsonl'), 1024)
    ).rejects.toThrow(PluginSessionTransferPathError)
  })
})
