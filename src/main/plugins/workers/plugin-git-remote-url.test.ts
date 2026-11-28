import { describe, expect, it } from 'vitest'
import { pluginGitRemoteUrl } from './plugin-git-remote-url'

describe('pluginGitRemoteUrl', () => {
  it.each([
    ['https://alice:ghp_secret@github.com/acme/app.git', 'https://github.com/acme/app.git'],
    ['https://ghp_secret@github.com/acme/app.git', 'https://github.com/acme/app.git'],
    ['https://github.com/acme/app.git?access_token=secret#frag', 'https://github.com/acme/app.git'],
    [
      'ssh://git@gitlab.example.com:2222/acme/app.git',
      'ssh://git@gitlab.example.com:2222/acme/app.git'
    ],
    [
      'ssh://git:secret@gitlab.example.com/acme/app.git',
      'ssh://git@gitlab.example.com/acme/app.git'
    ],
    ['git@github.com:acme/app.git', 'git@github.com:acme/app.git']
  ])('keeps only safe parts of %s', (remote, expected) => {
    expect(pluginGitRemoteUrl(remote)).toBe(expected)
  })

  it.each([
    'not a url token=secret',
    'git@github.com:acme/app.git?token=secret',
    'user:pw@host:path',
    'javascript:alert(1)'
  ])('omits %s', (remote) => {
    expect(pluginGitRemoteUrl(remote)).toBeUndefined()
  })
})
