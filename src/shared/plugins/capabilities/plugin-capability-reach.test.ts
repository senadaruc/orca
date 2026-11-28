import { describe, expect, it } from 'vitest'
import { effectivePluginCapabilityKinds } from './plugin-capability-reach'

const capabilities = [
  { kind: 'workspace:read' as const },
  { kind: 'session:read' as const },
  { kind: 'terminal:send' as const }
]

describe('effectivePluginCapabilityKinds', () => {
  it('drops worker-only grants from a format 1 panel plugin without a worker', () => {
    expect(
      effectivePluginCapabilityKinds({
        capabilities,
        contributes: { panels: [{ id: 'p' }] }
      })
    ).toEqual(['workspace:read'])
  })

  it('drops worker-only grants from a format 2 sandboxed-ui plugin', () => {
    expect(
      effectivePluginCapabilityKinds({ execution: 'sandboxed-ui', capabilities, contributes: {} })
    ).toEqual(['workspace:read'])
  })

  it('keeps every grant of a plugin with a worker', () => {
    expect(
      effectivePluginCapabilityKinds({ main: 'main.mjs', capabilities, contributes: {} })
    ).toEqual(['workspace:read', 'session:read', 'terminal:send'])
  })
})
