import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { localOrcadTemplateEnv } from './build-mac-local.mjs'

const roots = []

async function manifestPath(targets) {
  const root = await mkdtemp(join(tmpdir(), 'orca-build-mac-local-'))
  roots.push(root)
  const path = join(root, 'orcad-template.json')
  if (targets) {
    await writeFile(path, JSON.stringify({ targets }))
  }
  return path
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('localOrcadTemplateEnv', () => {
  it('refuses to package without a template unless opted out', async () => {
    const missing = await manifestPath(null)
    expect(() => localOrcadTemplateEnv({}, missing)).toThrow(/is missing/)
    expect(localOrcadTemplateEnv({ ORCA_REQUIRE_ORCAD_TEMPLATE: '0' }, missing)).toEqual({})
  })

  it('requires the template and verifies only its base targets', async () => {
    const path = await manifestPath({ 'linux-x64-glibc': {}, 'linux-x64-glibc217': {} })
    expect(localOrcadTemplateEnv({}, path)).toEqual({
      ORCA_REQUIRE_ORCAD_TEMPLATE: '1',
      ORCA_LOCAL_ORCAD_TEMPLATE_TARGETS: 'linux-x64-glibc'
    })
  })
})
