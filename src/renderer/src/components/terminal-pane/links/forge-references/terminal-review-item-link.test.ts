import { describe, expect, it } from 'vitest'
import { resolveTerminalReviewItemLink } from './terminal-review-item-link'

const gitlab = { provider: 'gitlab', webBaseUrl: 'https://gitlab.com/imperum/imperum' } as const
const github = { provider: 'github', webBaseUrl: 'https://github.com/acme/app' } as const

describe('resolveTerminalReviewItemLink', () => {
  it('resolves GitLab merge requests and issues of the workspace project', () => {
    expect(
      resolveTerminalReviewItemLink(
        'https://gitlab.com/imperum/imperum/-/merge_requests/2935',
        gitlab
      )
    ).toEqual({
      provider: 'gitlab',
      host: 'gitlab.com',
      path: 'imperum/imperum',
      number: 2935,
      type: 'mr'
    })
    expect(
      resolveTerminalReviewItemLink('https://gitlab.com/Imperum/Imperum/-/issues/41#note_1', gitlab)
    ).toEqual({
      provider: 'gitlab',
      host: 'gitlab.com',
      path: 'Imperum/Imperum',
      number: 41,
      type: 'issue'
    })
  })

  it('resolves GitHub pull requests and issues of the workspace repository', () => {
    expect(
      resolveTerminalReviewItemLink('https://github.com/acme/app/pull/7/files', github)
    ).toEqual({
      provider: 'github',
      host: 'github.com',
      owner: 'acme',
      repo: 'app',
      number: 7,
      type: 'pr'
    })
    expect(resolveTerminalReviewItemLink('https://github.com/acme/app/issues/41', github)).toEqual({
      provider: 'github',
      host: 'github.com',
      owner: 'acme',
      repo: 'app',
      number: 41,
      type: 'issue'
    })
  })

  it('refuses other projects, other hosts and other forges', () => {
    expect(
      resolveTerminalReviewItemLink('https://gitlab.com/imperum/other/-/merge_requests/1', gitlab)
    ).toBeNull()
    expect(
      resolveTerminalReviewItemLink(
        'https://gitlab.example.com/imperum/imperum/-/merge_requests/1',
        gitlab
      )
    ).toBeNull()
    expect(resolveTerminalReviewItemLink('https://github.com/acme/fork/pull/7', github)).toBeNull()
    expect(resolveTerminalReviewItemLink('https://github.com/acme/app/pull/7', gitlab)).toBeNull()
  })

  it('refuses non-review URLs and workspaces without a forge', () => {
    expect(
      resolveTerminalReviewItemLink('https://gitlab.com/imperum/imperum/-/pipelines/9', gitlab)
    ).toBeNull()
    expect(
      resolveTerminalReviewItemLink('https://github.com/acme/app/commit/abc', github)
    ).toBeNull()
    expect(
      resolveTerminalReviewItemLink('https://gitlab.com/imperum/imperum/-/merge_requests/2', null)
    ).toBeNull()
  })
})
