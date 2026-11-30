import { open } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { isPlainObject } from '../agent-hooks/hooks-json-read'
import { parseClaudeAgentViewBindings } from './agent-view/agent-view-keybindings'

const MAX_KEYBINDINGS_BYTES = 64 * 1024
const MENU_KEY = /(?:^|\s)(?:up|down|arrowup|arrowdown|enter|return)(?=\s|$)/i

export async function hasDefaultClaudeMenuBindings(transcriptPath: string): Promise<boolean> {
  if (!isAbsolute(transcriptPath) || !transcriptPath.endsWith('.jsonl')) {
    return false
  }
  const projects = dirname(dirname(transcriptPath))
  if (basename(projects) !== 'projects') {
    return false
  }
  try {
    const file = await open(join(dirname(projects), 'keybindings.json'))
    let source: string
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > MAX_KEYBINDINGS_BYTES) {
        return false
      }
      const data = Buffer.alloc(info.size + 1)
      const { bytesRead } = await file.read(data)
      if (bytesRead !== info.size) {
        return false
      }
      source = data.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
    const config = parseClaudeAgentViewBindings(source)
    return (
      config !== null &&
      (config.bindings === undefined ||
        (Array.isArray(config.bindings) &&
          config.bindings.every(
            (block) =>
              isPlainObject(block) &&
              isPlainObject(block.bindings) &&
              !Object.keys(block.bindings).some((key) => MENU_KEY.test(key))
          )))
    )
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
  }
}
