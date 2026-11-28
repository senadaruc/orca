import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import { describe, expect, it } from 'vitest'
import type { GrazrApiModeRequest } from '../../shared/grazr-api-types'
import { createGrazrEngineRunner, type GrazrEngineRunnerDeps } from './grazr-engine-runner'
import { changeGrazrApiMode } from './grazr-pool-api-mode'
import { createGrazrService } from './grazr-service'

type Reply = Pick<ProcessResult, 'code' | 'stdout' | 'stderr'>

// The engine on this computer: `status` reports `version`, every other verb answers `reply`.
function harness(version: string, reply: Reply) {
  const verbs: string[][] = []
  const runProcess: GrazrEngineRunnerDeps['runProcess'] = (spec: ProcessSpec) => {
    const args = (spec.args ?? []).slice(1)
    const status = args[0] === 'status'
    if (!status) {
      verbs.push(args)
    }
    return Promise.resolve({
      signal: null,
      timedOut: false,
      ...(status ? { code: 0, stdout: JSON.stringify({ version, pool: null }), stderr: '' } : reply)
    })
  }
  const service = createGrazrService({
    runner: createGrazrEngineRunner({
      runProcess,
      execCommand: () => Promise.reject(new Error('no ssh here')),
      homedir: () => '/Users/a',
      platform: 'darwin'
    }),
    resolve: () => ({ kind: 'local' }),
    getConnection: () => undefined,
    execCommand: () => Promise.reject(new Error('deploy is not scripted')),
    resolveEngineRoot: () => '/app/resources/grazr/engine',
    readEngineVersion: () => Promise.resolve('0.4.7+fork.23'),
    copyDir: () => Promise.resolve(),
    homedir: () => '/Users/a',
    platform: 'darwin'
  })
  return { deps: { grazr: service }, verbs }
}

const ON: GrazrApiModeRequest = {
  op: 'on',
  host: { kind: 'local' },
  onExhausted: 'stop',
  allowUnattested: false
}

describe('changeGrazrApiMode', () => {
  it('turns API mode on with the chosen rule and reads the JSON reply', async () => {
    const { deps, verbs } = harness('0.4.7+fork.23', {
      code: 0,
      stdout: JSON.stringify({ ok: true, lines: ['API mode on'], warnings: ['check hooks'] }),
      stderr: ''
    })

    const result = await changeGrazrApiMode(deps, ON)

    expect(verbs).toEqual([['api-mode', 'on', '--on-exhausted', 'stop', '--json']])
    expect(result).toEqual({ ok: true, lines: ['API mode on'], warnings: ['check hooks'] })
  })

  it('confirms an attestation with org set LABEL attested yes', async () => {
    const { deps, verbs } = harness('0.4.7+fork.23', {
      code: 0,
      stdout: 'home: ready\n',
      stderr: ''
    })

    const result = await changeGrazrApiMode(deps, {
      op: 'attest',
      host: { kind: 'local' },
      label: 'home',
      attested: true
    })

    expect(verbs).toEqual([['org', 'set', 'home', 'attested', 'yes']])
    expect(result).toEqual({ ok: true, lines: ['home: ready'], warnings: [] })
  })

  it('passes on the refusal the engine gives in its reply', async () => {
    const { deps } = harness('0.4.7+fork.23', {
      code: 1,
      stdout: JSON.stringify({
        ok: false,
        error: 'No organization of the credit pool can take it'
      }),
      stderr: ''
    })

    expect(await changeGrazrApiMode(deps, ON)).toEqual({
      ok: false,
      reason: 'refused',
      message: 'No organization of the credit pool can take it'
    })
  })

  it('reads a usage reply as an engine too old for the verb', async () => {
    const { deps } = harness('0.4.7+fork.23', {
      code: 2,
      stdout: '',
      stderr: 'usage: grazr.py statusline|decide|install\n'
    })

    expect(await changeGrazrApiMode(deps, ON)).toMatchObject({
      ok: false,
      reason: 'engine-too-old'
    })
  })

  it('turns an engine from before API mode away without running the verb', async () => {
    const { deps, verbs } = harness('0.4.7+fork.22', { code: 0, stdout: '', stderr: '' })

    const result = await changeGrazrApiMode(deps, { op: 'next', host: { kind: 'local' } })

    expect(result).toMatchObject({ ok: false, reason: 'engine-too-old' })
    expect(verbs).toEqual([])
  })
})
