import { describe, expect, it } from 'vitest'
import type { PluginHostListEntry } from '../../../preload/api-types'
import { collectPluginTerminalMenuGroups, findPluginPrimaryLinkItem } from './plugin-menu-items'

function plugin(
  pluginKey: string,
  status: PluginHostListEntry['status'],
  primary?: 'reviewLink'
): PluginHostListEntry {
  return {
    pluginKey,
    consentFingerprint: 'sha256-test',
    name: pluginKey,
    version: '1.0.0',
    publisher: 'samples',
    status,
    needsReconsent: false,
    isDev: false,
    official: false,
    bundled: false,
    capabilities: [{ kind: 'terminal:read', description: '' }],
    panels: [],
    commands: [
      { id: 'open', title: 'Open', context: 'global', handler: { type: 'worker' }, keybindings: [] }
    ],
    menus: [{ location: 'terminal/link', command: 'open', ...(primary ? { primary } : {}) }],
    hasWorker: true,
    restarts: 0
  }
}

function primaryOwner(plugins: PluginHostListEntry[], url: string): string | null {
  return (
    findPluginPrimaryLinkItem(collectPluginTerminalMenuGroups(plugins, 'terminal/link'), url)
      ?.command.pluginKey ?? null
  )
}

describe('plugin primary link item', () => {
  const mergeRequest = 'https://gitlab.example.com/group/sub/app/-/merge_requests/12'

  it('claims merge and pull request links on any host, never issues or other links', () => {
    const plugins = [plugin('samples.review', 'running', 'reviewLink')]

    expect(primaryOwner(plugins, mergeRequest)).toBe('samples.review')
    expect(primaryOwner(plugins, 'https://ghe.example.com/acme/app/pull/7/files')).toBe(
      'samples.review'
    )
    expect(primaryOwner(plugins, 'https://gitlab.com/acme/app/-/issues/41')).toBeNull()
    expect(primaryOwner(plugins, 'https://github.com/acme/app/issues/41')).toBeNull()
    expect(primaryOwner(plugins, 'https://example.com/acme/app')).toBeNull()
  })

  it('goes to the first live plugin that declares it', () => {
    expect(
      primaryOwner(
        [
          plugin('samples.plain', 'running'),
          plugin('samples.off', 'disabled', 'reviewLink'),
          plugin('samples.first', 'idle', 'reviewLink'),
          plugin('samples.second', 'running', 'reviewLink')
        ],
        mergeRequest
      )
    ).toBe('samples.first')
    expect(
      primaryOwner(
        [plugin('samples.errored', 'errored', 'reviewLink'), plugin('samples.pending', 'pending')],
        mergeRequest
      )
    ).toBeNull()
  })
})
