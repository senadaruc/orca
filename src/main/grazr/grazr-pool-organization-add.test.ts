import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GrazrPoolAddRequest } from '../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../shared/grazr-host'
import { sshCommandExitError } from '../ssh/remote-exec/remote-exec-command'
import {
  createGrazrEngineRunner,
  type GrazrEngineRunnerDeps,
  type GrazrSshConnection
} from './grazr-engine-runner'
import { addGrazrPoolOrganization } from './grazr-pool-organization-add'
import { createGrazrService } from './grazr-service'

const MARKER = 'sk-ant-api03-MARKERkeyNEVERtoLEAVEmain'
const STATUS = JSON.stringify({ version: '0.4.7+fork.22', pool: null })
const addedReply = (attestedAt: string | null): string =>
  JSON.stringify({
    ok: true,
    organization: {
      id: '0123456789abcdef',
      label: 'home',
      state: 'ready',
      grant_usd: 200,
      auto_reload_attested_at: attestedAt
    },
    warning: attestedAt === null ? 'Warning: unless the Console shows no purchased credits' : null
  })
const ADDED = addedReply('2026-11-28T10:01:24.982496Z')

type RemoteEngine = (stdin: string, command: string) => string

const connectionOf = (): GrazrSshConnection => ({
  exec: () => Promise.reject(new Error('not scripted')),
  execWithClosedStdin: () => Promise.reject(new Error('not scripted')),
  usesSystemSshTransport: () => false,
  uploadDirectory: () => Promise.resolve()
})

// The engine on this computer and on each ssh target, at the process and ssh-exec seams.
function harness(remotes: Record<string, RemoteEngine>) {
  const argvAndEnv: string[] = []
  const localArgs: string[][] = []
  const stdinSeen: string[] = []
  const inputs: Uint8Array[] = []
  const connections = new Map(Object.keys(remotes).map((id) => [id, connectionOf()]))
  const runProcess: GrazrEngineRunnerDeps['runProcess'] = (spec: ProcessSpec) => {
    argvAndEnv.push(JSON.stringify({ args: spec.args, env: spec.env }))
    localArgs.push([...(spec.args ?? [])])
    const result = (stdout: string): Promise<ProcessResult> =>
      Promise.resolve({ code: 0, signal: null, stdout, stderr: '', timedOut: false })
    if (spec.args?.includes('add')) {
      if (spec.input instanceof Uint8Array) {
        inputs.push(spec.input)
        stdinSeen.push(Buffer.from(spec.input).toString('utf8'))
      }
      return result(ADDED)
    }
    return result(STATUS)
  }
  const execCommand: GrazrEngineRunnerDeps['execCommand'] = async (
    connection,
    command,
    options
  ) => {
    argvAndEnv.push(command)
    if (!command.includes("'add'")) {
      return STATUS
    }
    let text = ''
    for await (const chunk of options?.stdin ?? []) {
      text += String(chunk)
    }
    stdinSeen.push(text)
    const id = [...connections].find(([, candidate]) => candidate === connection)?.[0] ?? ''
    return remotes[id](text, command)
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
    readEngineVersion: () => Promise.resolve('0.4.7+fork.22'),
    copyDir: () => Promise.resolve(),
    homedir: () => '/Users/a',
    platform: 'darwin'
  })
  return { service, argvAndEnv, localArgs, stdinSeen, inputs }
}

const ssh = (sshTargetId: string): GrazrHostRef => ({ kind: 'ssh', sshTargetId })

const request = (host: GrazrHostRef, key = MARKER): GrazrPoolAddRequest => ({
  host,
  label: 'home',
  account: 'acct-1',
  grantUsd: 200,
  renewsDay: 14,
  attested: true,
  key
})

// The engine refuses with the key in its text, which the real engine never does.
const refusing =
  (error: (stdin: string) => string): RemoteEngine =>
  (stdin, command) => {
    const stdout = JSON.stringify({ ok: false, error: error(stdin) })
    throw sshCommandExitError(command, 1, stdout, `grazr: refused ${stdin}\n${stdout}`)
  }

describe('addGrazrPoolOrganization', () => {
  const logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method)
  )
  const logged = (): string => JSON.stringify(logSpies.flatMap((spy) => spy.mock.calls))
  afterEach(() => {
    for (const spy of logSpies) {
      spy.mockClear()
    }
  })

  it('hands the key to org add on stdin alone and zeroes it after the run', async () => {
    const { service, argvAndEnv, localArgs, stdinSeen, inputs } = harness({})

    const result = await addGrazrPoolOrganization({ grazr: service }, request({ kind: 'local' }))

    expect(result).toEqual({ ok: true, label: 'home', state: 'ready', attested: true })
    expect(stdinSeen).toEqual([MARKER])
    expect(localArgs.find((args) => args.includes('add'))).toEqual([
      '/Users/a/.local/share/orca-grazr/engine/grazr.py',
      'org',
      'add',
      '--stdin',
      '--label',
      'home',
      '--account',
      'acct-1',
      '--grant',
      '200',
      '--renews-day',
      '14',
      '--attest-no-paid-credits',
      '--json'
    ])
    expect(argvAndEnv.join('\n')).not.toContain(MARKER)
    expect(inputs[0]?.every((byte) => byte === 0)).toBe(true)
    expect(logged()).not.toContain(MARKER)
  })

  it('reports the attestation the engine recorded, not the one asked for', async () => {
    const { service } = harness({ box: () => addedReply(null) })

    const result = await addGrazrPoolOrganization({ grazr: service }, request(ssh('box')))

    expect(result).toEqual({ ok: true, label: 'home', state: 'ready', attested: false })
  })

  it('keeps the key out of every refusal, also one that echoes it', async () => {
    const plain = 'plainKEYwithoutTHEusualPREFIX42'
    const { service, argvAndEnv, stdinSeen } = harness({
      twin: refusing((stdin) => `That key is already added as home (${stdin})`),
      odd: refusing(
        (stdin) => `That is not an Anthropic API key (they start with sk-ant-api), got ${stdin}`
      ),
      gone: () => {
        throw new Error(`socket closed while sending ${MARKER}`)
      }
    })
    const deps = { grazr: service }

    const results = [
      await addGrazrPoolOrganization(deps, request(ssh('twin'))),
      await addGrazrPoolOrganization(deps, request(ssh('odd'), plain)),
      await addGrazrPoolOrganization(deps, request(ssh('gone'))),
      await addGrazrPoolOrganization(
        { grazr: { status: service.status, onHost: () => Promise.reject(new Error(MARKER)) } },
        request({ kind: 'local' })
      )
    ]

    expect(results).toEqual([
      { ok: false, reason: 'refused', message: 'That key is already added as home ([redacted])' },
      {
        ok: false,
        reason: 'refused',
        message: 'That is not an Anthropic API key (they start with sk-ant-api), got [redacted]'
      },
      { ok: false, reason: 'refused', message: 'socket closed while sending [redacted]' },
      { ok: false, reason: 'refused', message: '[redacted]' }
    ])
    expect(stdinSeen).toEqual([MARKER, plain, MARKER])
    const everything = `${JSON.stringify(results)}\n${argvAndEnv.join('\n')}\n${logged()}`
    expect(everything).not.toContain(MARKER)
    expect(everything).not.toContain(plain)
  })
})
