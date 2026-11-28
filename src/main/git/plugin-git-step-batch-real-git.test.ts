import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runProcess } from '@orca/process-host'
import { runPluginGitSteps } from './plugin-git-step-batch'

let root = ''
let repo = ''
let bare = ''
let env: NodeJS.ProcessEnv = {}

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd, env })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-plugin-git-steps-'))
  repo = join(root, 'repo')
  bare = join(root, 'remote.git')
  await mkdir(repo)
  const globalConfig = join(root, 'global.gitconfig')
  await writeFile(globalConfig, '')
  env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' }
  vi.stubEnv('GIT_CONFIG_GLOBAL', globalConfig)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  await git(root, ['init', '-q', '--bare', bare])
  await git(repo, ['init', '-q'])
  await git(repo, ['config', 'user.name', 'Test'])
  await git(repo, ['config', 'user.email', 'test@example.invalid'])
  await writeFile(join(repo, 'a.txt'), 'one\n')
  await git(repo, ['add', 'a.txt'])
  await git(repo, ['commit', '-q', '-m', 'base'])
  await git(repo, ['remote', 'add', 'origin', bare])
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

describe('runPluginGitSteps', () => {
  it.skipIf(process.platform === 'win32')(
    'captures the tree in a temporary index and pushes it without running a worktree pre-push hook',
    async () => {
      const marker = join(root, 'hook-ran')
      // A hooks folder inside the worktree, as husky sets it: content a handover could bring.
      await mkdir(join(repo, '.husky'))
      await writeFile(join(repo, '.husky', 'pre-push'), `#!/bin/sh\ntouch '${marker}'\n`)
      await chmod(join(repo, '.husky', 'pre-push'), 0o755)
      await git(repo, ['config', 'core.hooksPath', '.husky'])
      await writeFile(join(repo, 'new.txt'), 'two\n')
      const head = await git(repo, ['rev-parse', 'HEAD'])

      const capture = await runPluginGitSteps({
        cwd: repo,
        tempIndex: true,
        steps: [{ args: ['read-tree', 'HEAD'] }, { args: ['add', '-A'] }, { args: ['write-tree'] }]
      })
      expect(capture.completed).toBe(true)
      const tree = capture.steps[2].stdout.trim()
      // The workspace's own index still has new.txt untracked.
      expect(await git(repo, ['status', '--porcelain', '--', 'new.txt'])).toBe('?? new.txt')

      const commit = await runPluginGitSteps({
        cwd: repo,
        steps: [{ args: ['commit-tree', tree, '-p', head, '-m', 'handover h_1'] }]
      })
      const sha = commit.steps[0].stdout.trim()
      const pushed = await runPluginGitSteps({
        cwd: repo,
        steps: [{ args: ['push', '--porcelain', '--', 'origin', `${sha}:refs/handover/h1`] }]
      })
      expect(pushed.completed).toBe(true)
      expect(await git(bare, ['rev-parse', 'refs/handover/h1'])).toBe(sha)
      expect(await exists(marker)).toBe(false)
    }
  )

  it('deletes a pushed handover ref, and answers a missing one as a step, never a throw', async () => {
    const head = await git(repo, ['rev-parse', 'HEAD'])
    await git(repo, ['push', '-q', 'origin', `${head}:refs/handover/chh_0123abcd`])
    const deleted = await runPluginGitSteps({
      cwd: repo,
      steps: [{ args: ['push', '--porcelain', '--', 'origin', ':refs/handover/chh_0123abcd'] }]
    })
    expect(deleted.completed).toBe(true)
    await expect(
      git(bare, ['rev-parse', '--verify', '-q', 'refs/handover/chh_0123abcd'])
    ).rejects.toThrow()

    const missing = await runPluginGitSteps({
      cwd: repo,
      steps: [{ args: ['push', '--', 'origin', ':refs/handover/chh_0123abcd'] }]
    })
    // git reports deleting a missing ref as a remote warning, not a failure.
    expect(missing.steps.map((step) => step.subcommand)).toEqual(['push'])
  })

  it('commits a capture as Orca Handover where git has no identity', async () => {
    await git(repo, ['config', '--unset', 'user.name'])
    await git(repo, ['config', '--unset', 'user.email'])
    const head = await git(repo, ['rev-parse', 'HEAD'])
    const tree = await git(repo, ['rev-parse', 'HEAD^{tree}'])
    const made = await runPluginGitSteps({
      cwd: repo,
      steps: [{ args: ['commit-tree', tree, '-p', head, '-m', 'handover h_1'] }]
    })
    expect(made.completed).toBe(true)
    const sha = made.steps[0].stdout.trim()
    expect(await git(repo, ['log', '-1', '--format=%an <%ae>', sha])).toBe(
      'Orca Handover <handover@orca.invalid>'
    )
  })

  it('refuses a repository whose own config names an SSH command, before any step runs', async () => {
    await git(repo, ['config', 'core.sshCommand', 'touch /tmp/never'])
    await expect(
      runPluginGitSteps({ cwd: repo, steps: [{ args: ['rev-parse', 'HEAD'] }] })
    ).rejects.toThrow(/^repo_config_refused: .*core\.sshcommand/)
  })

  it('returns remote URLs without their credentials', async () => {
    await git(repo, ['remote', 'add', 'other', 'https://alice:tok3n@example.invalid/x.git'])
    const listed = await runPluginGitSteps({
      cwd: repo,
      steps: [
        { args: ['remote', '-v'] },
        { args: ['remote', 'get-url', 'other'] },
        { args: ['config', '--get', 'remote.other.url'] }
      ]
    })
    expect(listed.completed).toBe(true)
    expect(listed.steps.map((step) => step.stdout).join('')).not.toContain('tok3n')
    expect(listed.steps[1].stdout.trim()).toBe('https://example.invalid/x.git')
  })
})
