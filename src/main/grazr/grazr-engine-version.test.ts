import { describe, expect, it } from 'vitest'
import { isEngineVersionOlder } from './grazr-engine-version'

describe('isEngineVersionOlder', () => {
  it('compares the fork number after an equal base version', () => {
    expect(isEngineVersionOlder('0.4.7+fork.15', '0.4.7+fork.16')).toBe(true)
    expect(isEngineVersionOlder('0.4.7+fork.16', '0.4.7+fork.19')).toBe(true)
    expect(isEngineVersionOlder('0.4.7+fork.19', '0.4.7+fork.19')).toBe(false)
  })

  it('does not count a newer installed engine as outdated', () => {
    expect(isEngineVersionOlder('0.4.7+fork.19', '0.4.7+fork.16')).toBe(false)
    expect(isEngineVersionOlder('0.5.0', '0.4.7+fork.19')).toBe(false)
  })

  it('reads an upstream build as older than any fork build of its base', () => {
    expect(isEngineVersionOlder('0.4.7', '0.4.7+fork.1')).toBe(true)
    expect(isEngineVersionOlder('0.4.6+fork.30', '0.4.7')).toBe(true)
  })
})
