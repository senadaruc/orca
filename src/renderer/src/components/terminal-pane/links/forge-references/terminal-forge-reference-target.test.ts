import { describe, expect, it } from 'vitest'
import {
  buildTerminalForgeReferenceUrl,
  resolveTerminalForgeReferenceTarget
} from './terminal-forge-reference-target'

function repoWithRemote(remoteUrl: string) {
  return { gitRemoteIdentity: { canonicalKey: 'unused/key', remoteName: 'origin', remoteUrl } }
}

function urlsFor(remoteUrl: string, isKnownGitLabOrigin?: (origin: string) => boolean) {
  const target = resolveTerminalForgeReferenceTarget(repoWithRemote(remoteUrl), isKnownGitLabOrigin)
  return target
    ? {
        mergeRequest: buildTerminalForgeReferenceUrl(target, { sigil: '!', number: 2935 }),
        issue: buildTerminalForgeReferenceUrl(target, { sigil: '#', number: 41 })
      }
    : null
}

describe('resolveTerminalForgeReferenceTarget', () => {
  it('links gitlab.com https remotes', () => {
    expect(urlsFor('https://gitlab.com/acme/app.git')).toEqual({
      mergeRequest: 'https://gitlab.com/acme/app/-/merge_requests/2935',
      issue: 'https://gitlab.com/acme/app/-/issues/41'
    })
  })

  it('links gitlab.com ssh remotes with subgroups', () => {
    expect(urlsFor('git@gitlab.com:acme/platform/tools/app.git')).toEqual({
      mergeRequest: 'https://gitlab.com/acme/platform/tools/app/-/merge_requests/2935',
      issue: 'https://gitlab.com/acme/platform/tools/app/-/issues/41'
    })
  })

  it('links self-hosted GitLab named hosts and hosts the workspace proved are GitLab', () => {
    expect(urlsFor('ssh://git@gitlab.example.test:2222/team/app.git')).toEqual({
      mergeRequest: 'https://gitlab.example.test/team/app/-/merge_requests/2935',
      issue: 'https://gitlab.example.test/team/app/-/issues/41'
    })
    expect(
      urlsFor(
        'git@git.example.test:team/app.git',
        (origin) => origin === 'https://git.example.test'
      )
    ).toEqual({
      mergeRequest: 'https://git.example.test/team/app/-/merge_requests/2935',
      issue: 'https://git.example.test/team/app/-/issues/41'
    })
  })

  it('links GitHub issues only, for https and ssh remotes', () => {
    expect(urlsFor('https://github.com/acme/app.git')).toEqual({
      mergeRequest: null,
      issue: 'https://github.com/acme/app/issues/41'
    })
    expect(urlsFor('git@github.com:acme/app.git')).toEqual({
      mergeRequest: null,
      issue: 'https://github.com/acme/app/issues/41'
    })
  })

  it('never carries remote credentials into the link', () => {
    expect(urlsFor('https://user:secret-token@gitlab.com/acme/app.git')).toEqual({
      mergeRequest: 'https://gitlab.com/acme/app/-/merge_requests/2935',
      issue: 'https://gitlab.com/acme/app/-/issues/41'
    })
    expect(urlsFor('user:secret@gitlab.com:acme/app.git')).toBeNull()
  })

  it('leaves unknown hosts, other forges and missing remotes unlinked', () => {
    expect(urlsFor('git@git.example.test:team/app.git')).toBeNull()
    expect(urlsFor('git@bitbucket.org:acme/app.git')).toBeNull()
    expect(urlsFor('/srv/git/app.git')).toBeNull()
    expect(resolveTerminalForgeReferenceTarget({ gitRemoteIdentity: null })).toBeNull()
  })
})
