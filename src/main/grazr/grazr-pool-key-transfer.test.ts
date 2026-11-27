import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GrazrHostRef } from '../../shared/grazr-host'
import { sshCommandExitError } from '../ssh/remote-exec/remote-exec-command'
import {
  createGrazrEngineRunner,
  type GrazrEngineRunnerDeps,
  type GrazrSshConnection
} from './grazr-engine-runner'
import { sendGrazrPoolKeys } from './grazr-pool-key-transfer'
import { createGrazrService } from './grazr-service'

const MARKER = 'sk-ant-api03-MARKERkeyNEVERtoLEAVEmain'
const EXPORTED = `{"grazr_org_export": 1, "organizations": [{"label": "home", "key": "${MARKER}"}]}\n`
const statusJson = (version: string): string => JSON.stringify({ version, pool: null })

type FakeHost = { version: string; importReply?: string }

const connectionOf = (): GrazrSshConnection => ({
  exec: () => Promise.reject(new Error('not scripted')),
  execWithClosedStdin: () => Promise.reject(new Error('not scripted')),
  usesSystemSshTransport: () => false,
  uploadDirectory: () => Promise.resolve()
})

const IMPORTED = JSON.stringify({
  ok: true,
  organizations: [
    {
      label: 'home',
      id: '0123456789abcdef',
      result: 'created',
      key_replaced: false,
      renamed_from: null,
      notes: []
    }
  ]
})

// The engine on this computer and on each ssh target, at the process and ssh-exec seams.
function harness(local: FakeHost, remotes: Record<string, FakeHost>) {
  const exportBuffers: Buffer[] = []
  const argvAndEnv: string[] = []
  const stdinSeen: string[] = []
  const connections = new Map(Object.keys(remotes).map((id) => [id, connectionOf()]))
  const hostOf = (connection: unknown): FakeHost => {
    const id = [...connections].find(([, candidate]) => candidate === connection)?.[0]
    return remotes[id ?? '']
  }
  const runProcess: GrazrEngineRunnerDeps['runProcess'] = (spec: ProcessSpec) => {
    argvAndEnv.push(JSON.stringify({ args: spec.args, env: spec.env }))
    const result = (overrides: Partial<ProcessResult>): Promise<ProcessResult> =>
      Promise.resolve({
        code: 0,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        ...overrides
      })
    if (spec.args?.includes('export')) {
      const bytes = Buffer.from(EXPORTED, 'utf8')
      exportBuffers.push(bytes)
      return result({
        stdoutBytes: bytes,
        stderr: 'grazr: work has no key on this host, so it was not exported\n'
      })
    }
    return result({ stdout: statusJson(local.version) })
  }
  const execCommand: GrazrEngineRunnerDeps['execCommand'] = async (
    connection,
    command,
    options
  ) => {
    argvAndEnv.push(command)
    const host = hostOf(connection)
    // An ssh export fails after printing the document, as a broken pipe could leave it.
    if (command.includes("'export'")) {
      throw sshCommandExitError(command, 1, EXPORTED, `grazr: pipe closed\n${EXPORTED.trim()}`)
    }
    if (command.includes("'import'")) {
      let text = ''
      for await (const chunk of options?.stdin ?? []) {
        text += String(chunk)
      }
      stdinSeen.push(text)
      return host.importReply ?? IMPORTED
    }
    return statusJson(host.version)
  }
  const service = createGrazrService({
    runner: createGrazrEngineRunner({
      runProcess,
      execCommand,
      homedir: () => '/Users/a',
      platform: 'darwin'
    }),
    resolve: (host) =>
      host.kind === 'ssh'
        ? { kind: 'ssh', sshTargetId: host.sshTargetId, label: host.sshTargetId }
        : { kind: 'local' },
    getConnection: (id) => connections.get(id),
    execCommand: () => Promise.reject(new Error('deploy is not scripted')),
    resolveEngineRoot: () => '/app/resources/grazr/engine',
    readEngineVersion: () => Promise.resolve('0.4.7+fork.19'),
    copyDir: () => Promise.resolve(),
    homedir: () => '/Users/a',
    platform: 'darwin'
  })
  return { service, exportBuffers, argvAndEnv, stdinSeen }
}

const ssh = (sshTargetId: string): GrazrHostRef => ({ kind: 'ssh', sshTargetId })
const LOCAL: GrazrHostRef = { kind: 'local' }

function loggedText(spies: ReturnType<typeof vi.spyOn>[]): string {
  return JSON.stringify(spies.flatMap((spy) => spy.mock.calls))
}

describe('sendGrazrPoolKeys', () => {
  const logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method)
  )
  afterEach(() => {
    for (const spy of logSpies) {
      spy.mockClear()
    }
  })

  it('pipes the keys to each target over stdin alone and returns no key anywhere', async () => {
    const { service, exportBuffers, argvAndEnv, stdinSeen } = harness(
      { version: '0.4.7+fork.19' },
      {
        box: { version: '0.4.7+fork.19' },
        old: { version: '0.4.7+fork.16' },
        locked: {
          version: '0.4.7+fork.19',
          importReply: JSON.stringify({
            ok: false,
            error: `The keychain would not store the key of home (refused ${MARKER}).`
          })
        }
      }
    )

    const result = await sendGrazrPoolKeys(
      { grazr: service },
      { fromHost: LOCAL, toHosts: [ssh('box'), ssh('old'), ssh('locked')], labels: 'all' }
    )

    expect(result.source).toEqual({
      ok: true,
      notes: ['work has no key on this host, so it was not exported']
    })
    expect(result.targets.map((target) => [target.hostLabel, target.outcome])).toEqual([
      [
        'box',
        {
          ok: true,
          organizations: [
            {
              label: 'home',
              id: '0123456789abcdef',
              result: 'created',
              keyReplaced: false,
              renamedFrom: null,
              notes: []
            }
          ]
        }
      ],
      [
        'old',
        {
          ok: false,
          reason: 'engine-too-old',
          message:
            'The engine on old (0.4.7+fork.16) is older than the credit pool. Update it first.'
        }
      ],
      [
        'locked',
        {
          ok: false,
          reason: 'keychain-locked',
          message: 'The keychain would not store the key of home (refused [redacted]).'
        }
      ]
    ])
    expect(stdinSeen).toEqual([EXPORTED, EXPORTED])
    expect(JSON.stringify(result)).not.toContain(MARKER)
    expect(argvAndEnv.join('\n')).not.toContain(MARKER)
    expect(loggedText(logSpies)).not.toContain(MARKER)
    expect(exportBuffers[0]?.every((byte) => byte === 0)).toBe(true)
  })

  it('keeps an ssh export that failed after printing the keys out of its failure', async () => {
    const { service } = harness(
      { version: '0.4.7+fork.19' },
      { source: { version: '0.4.7+fork.19' } }
    )

    const result = await sendGrazrPoolKeys(
      { grazr: service },
      { fromHost: ssh('source'), toHosts: [LOCAL], labels: ['home'] }
    )

    expect(result.source).toEqual({ ok: false, reason: 'refused', message: 'pipe closed' })
    expect(JSON.stringify(result)).not.toContain(MARKER)
    expect(loggedText(logSpies)).not.toContain(MARKER)
  })
})
