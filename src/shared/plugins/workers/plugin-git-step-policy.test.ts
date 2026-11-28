import { describe, expect, it } from 'vitest'
import { checkPluginGitStep } from './plugin-git-step-policy'
import { pluginGitStepArgv } from './plugin-git-step-argv'

const SHA = '0123456789abcdef0123456789abcdef01234567'
const TREE = 'fedcba9876543210fedcba9876543210fedcba98'

const allowed = (args: string[], tempIndex = false) => checkPluginGitStep(args, { tempIndex }).ok

describe('checkPluginGitStep', () => {
  it('allows the steps a handover capture, push, fetch and restore run', () => {
    expect(allowed(['rev-parse', '--show-toplevel'])).toBe(true)
    expect(allowed(['rev-parse', '--path-format=absolute', '--git-common-dir'])).toBe(true)
    expect(allowed(['config', '--get', 'remote.origin.url'])).toBe(true)
    expect(allowed(['remote'])).toBe(true)
    expect(
      allowed(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])
    ).toBe(true)
    expect(allowed(['read-tree', 'HEAD'], true)).toBe(true)
    expect(allowed(['add', '-A'], true)).toBe(true)
    expect(allowed(['write-tree'], true)).toBe(true)
    expect(allowed(['commit-tree', '--no-gpg-sign', TREE, '-p', SHA, '-m', 'handover h_1'])).toBe(
      true
    )
    expect(allowed(['diff', '--name-status', '-z', '--no-renames', SHA, TREE])).toBe(true)
    expect(allowed(['diff', '--name-status', '-z', 'HEAD', SHA])).toBe(true)
    expect(allowed(['rev-parse', '--verify', '-q', 'HEAD^{commit}'])).toBe(true)
    expect(allowed(['push', '--porcelain', '--', 'origin', `${SHA}:refs/handover/abc`])).toBe(true)
    expect(allowed(['push', '--', 'origin', `${SHA}:refs/heads/handover/abc`])).toBe(true)
    expect(
      allowed([
        'fetch',
        '--no-tags',
        '--no-recurse-submodules',
        '--',
        'origin',
        '+refs/handover/abc:refs/handover/h_1'
      ])
    ).toBe(true)
    expect(allowed(['rev-list', '--parents', '-n', '1', SHA])).toBe(true)
    expect(allowed(['log', '-1', '--format=%B', SHA])).toBe(true)
    expect(allowed(['restore', `--source=${SHA}`, '--worktree', '--', '.'])).toBe(true)
    expect(allowed(['update-ref', '-d', 'refs/handover/chh_0123abcd'])).toBe(true)
    expect(allowed(['remote', 'get-url', '--push', 'origin'])).toBe(true)
    expect(allowed(['worktree', 'list', '--porcelain'])).toBe(true)
  })

  it('refuses subcommands outside the list, aliases and leading global options', () => {
    expect(allowed(['-c', 'core.pager=sh', 'log'])).toBe(false)
    expect(allowed(['co', 'main'])).toBe(false)
    expect(allowed(['checkout-index', '--prefix=/tmp/out/', '-a'])).toBe(false)
    expect(allowed(['worktree', 'add', '../elsewhere', SHA])).toBe(false)
    expect(allowed(['gc'])).toBe(false)
    expect(allowed([])).toBe(false)
  })

  it('refuses options that run a program or name a file, also abbreviated', () => {
    expect(allowed(['fetch', '--upload-pack=touch /tmp/x', 'origin'])).toBe(false)
    expect(allowed(['fetch', '--upload-p=touch /tmp/x', 'origin'])).toBe(false)
    expect(allowed(['ls-remote', '-u', 'touch /tmp/x', 'origin'])).toBe(false)
    expect(allowed(['diff', '--output=/tmp/x'])).toBe(false)
    expect(allowed(['diff', '--out=/tmp/x'])).toBe(false)
    expect(allowed(['diff', '--ext-diff'])).toBe(false)
    expect(allowed(['diff', '--no-index', '/etc/passwd', 'x'])).toBe(false)
    expect(allowed(['cat-file', '--textconv', 'HEAD:a'])).toBe(false)
    expect(allowed(['log', '--show-signature', '-1'])).toBe(false)
    expect(allowed(['fetch', '--recurse-submodules', 'origin'])).toBe(false)
    expect(allowed(['log', '-c', 'x'])).toBe(false)
    expect(allowed(['commit-tree', '-S', TREE])).toBe(false)
    expect(allowed(['commit-tree', '-F', '/etc/passwd', TREE])).toBe(false)
    expect(allowed(['status', '\0'])).toBe(false)
  })

  it('refuses transport helpers, URLs and paths as remotes', () => {
    expect(allowed(['fetch', 'ext::sh -c touch% /tmp/x', 'refs/heads/x'])).toBe(false)
    expect(allowed(['fetch', '--', 'https://example.com/repo.git', 'refs/heads/x'])).toBe(false)
    expect(allowed(['fetch', '--', '../other-repo'])).toBe(false)
    expect(allowed(['push', '--', 'fd::17', `${SHA}:refs/handover/abc`])).toBe(false)
  })

  it('lets push create handover refs only, never force, delete or move other refs', () => {
    expect(allowed(['push', '--force', '--', 'origin', `${SHA}:refs/handover/abc`])).toBe(false)
    expect(allowed(['push', '--', 'origin', `+${SHA}:refs/handover/abc`])).toBe(false)
    expect(allowed(['push', '--', 'origin', `${SHA}:refs/heads/main`])).toBe(false)
    expect(allowed(['push', '--', 'origin', `HEAD:refs/handover/abc`])).toBe(false)
    expect(allowed(['push', '--', 'origin'])).toBe(false)
    expect(allowed(['push', '--mirror', '--', 'origin'])).toBe(false)
  })

  it('keeps fetch and update-ref away from branches, tags and remote-tracking refs', () => {
    expect(allowed(['fetch', '--', 'origin', '+refs/handover/abc:refs/heads/main'])).toBe(false)
    expect(allowed(['fetch', '--', 'origin', 'refs/heads/*:refs/x/*'])).toBe(false)
    expect(allowed(['fetch', '--prune', 'origin'])).toBe(false)
    expect(allowed(['update-ref', '-d', 'refs/heads/main'])).toBe(false)
    expect(allowed(['update-ref', 'refs/handover/h_1', SHA])).toBe(false)
    for (const ref of [
      'refs/Heads/main',
      'refs/replace/x',
      'refs/stash',
      'refs/notes/commits',
      'refs/handover/../x',
      'refs/imperum-handover/h_1'
    ]) {
      expect(allowed(['update-ref', '-d', ref])).toBe(false)
      expect(allowed(['fetch', '--', 'origin', `+refs/handover/abc:${ref}`])).toBe(false)
    }
    expect(allowed(['fetch', '--', 'origin', `${SHA}:refs/handover/chh_0123abcd`])).toBe(true)
    expect(allowed(['fetch', '--', 'origin', 'refs/heads/main:refs/handover/x'])).toBe(false)
  })

  it('keeps diff and path-taking reads inside the repository', () => {
    expect(allowed(['diff', '/etc/passwd', '/dev/null'])).toBe(false)
    expect(allowed(['diff', '--no-index', 'a', 'b'])).toBe(false)
    expect(allowed(['diff', 'a', 'b'])).toBe(false)
    expect(allowed(['diff', 'HEAD', '--', '../x'])).toBe(false)
    expect(allowed(['log', '--', '/etc/passwd'])).toBe(false)
    expect(allowed(['ls-tree', 'HEAD', '--', 'C:\\Windows'])).toBe(false)
    expect(allowed(['cat-file', '-p', 'HEAD:../x'])).toBe(false)
    expect(allowed(['add', '-A', '--', '../outside'], true)).toBe(false)
    expect(allowed(['restore', `--source=${SHA}`, '--worktree', '--', '/etc'])).toBe(false)
  })

  it('reads only config keys that hold no credential', () => {
    expect(allowed(['config', '--get', 'http.https://x/.extraheader'])).toBe(false)
    expect(allowed(['config', '--get', 'credential.helper'])).toBe(false)
    expect(allowed(['config', '--get', 'url.https://token@x/.insteadOf'])).toBe(false)
    expect(allowed(['config', '--get-regexp', '.'])).toBe(false)
    expect(allowed(['config', '--get-all', 'remote.origin.url'])).toBe(false)
    expect(allowed(['config', '--list'])).toBe(false)
  })

  it('runs every step, push included, with hooks pointed at a folder that does not exist', () => {
    expect(
      pluginGitStepArgv('push', ['--', 'origin', `${SHA}:refs/handover/abc`], '/tmp/none')
    ).toEqual([
      '-c',
      'protocol.ext.allow=never',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.pager=cat',
      '-c',
      'gc.auto=0',
      '-c',
      'maintenance.auto=false',
      '-c',
      'core.hooksPath=/tmp/none',
      '-c',
      'log.showSignature=false',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'push.gpgSign=false',
      '-c',
      'gpg.program=false',
      '-c',
      'gpg.ssh.program=false',
      '-c',
      'gpg.x509.program=false',
      '-c',
      'submodule.recurse=false',
      '-c',
      'fetch.recurseSubmodules=false',
      '-c',
      'push.recurseSubmodules=no',
      'push',
      '--no-recurse-submodules',
      '--',
      'origin',
      `${SHA}:refs/handover/abc`
    ])
  })

  it('touches the index only in a temporary one, and config only to read', () => {
    expect(allowed(['add', '-A'])).toBe(false)
    expect(allowed(['read-tree', 'HEAD'])).toBe(false)
    expect(allowed(['read-tree', '-u', '--reset', 'HEAD'], true)).toBe(false)
    expect(allowed(['restore', '--staged', '--', '.'])).toBe(false)
    expect(allowed(['config', 'user.name', 'x'])).toBe(false)
    expect(allowed(['config', '--get', '--global', 'user.name'])).toBe(false)
    expect(allowed(['config', '--get', 'user.name'])).toBe(true)
    expect(allowed(['remote', 'add', 'evil', 'https://example.com/x.git'])).toBe(false)
  })

  it('gives commit-tree Orca’s neutral identity only where git has none', () => {
    const args = ['commit-tree', TREE, '-p', SHA, '-m', 'handover h_1'] as const
    const unset = pluginGitStepArgv(args[0], args.slice(1), '/tmp/none', { neutralIdentity: true })
    const set = pluginGitStepArgv(args[0], args.slice(1), '/tmp/none')
    expect(unset.slice(unset.indexOf('commit-tree') - 4, unset.indexOf('commit-tree'))).toEqual([
      '-c',
      'user.name=Orca Handover',
      '-c',
      'user.email=handover@orca.invalid'
    ])
    expect(set.join(' ')).not.toContain('user.name')
    expect(set.slice(set.indexOf('commit-tree'))).toEqual([
      'commit-tree',
      '--no-gpg-sign',
      TREE,
      '-p',
      SHA,
      '-m',
      'handover h_1'
    ])
  })

  it('lets push delete exactly one handover ref, as :<ref>', () => {
    expect(allowed(['push', '--porcelain', '--', 'origin', ':refs/handover/chh_0123abcd'])).toBe(
      true
    )
    expect(allowed(['push', 'origin', ':refs/heads/handover/chh_0123abcd'])).toBe(true)
    for (const refused of [
      ['push', '--', 'origin', ':refs/heads/main'],
      ['push', '--', 'origin', ':refs/Heads/Main'],
      ['push', '--', 'origin', ':refs/handover/../x'],
      ['push', '--', 'origin', ':refs/handover/a', ':refs/handover/b'],
      ['push', '--', 'origin', ':refs/handover/a', `${SHA}:refs/handover/b`],
      ['push', '--', 'origin', `${SHA}:refs/handover/b`, ':refs/handover/a'],
      ['push', '--delete', 'origin', 'refs/handover/chh_0123abcd'],
      ['push', '--force', '--', 'origin', ':refs/handover/chh_0123abcd'],
      ['push', '--mirror', '--', 'origin', ':refs/handover/chh_0123abcd'],
      ['push', '--prune', '--', 'origin', ':refs/handover/chh_0123abcd']
    ]) {
      expect(allowed(refused)).toBe(false)
    }
  })
})
