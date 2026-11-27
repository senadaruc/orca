import { describe, expect, it } from 'vitest'
import { buildPluginTerminalMenuArgs } from './plugin-terminal-menu-args'

const base = {
  worktreeId: 'wt-1',
  paneKey: 'tab-1:leaf-1',
  terminalId: 'term_abc',
  readsTerminal: true,
  selection: '',
  linkUrl: null,
  cwd: '/home/me/repo'
}

describe('buildPluginTerminalMenuArgs', () => {
  it('passes selection, link and cwd with terminal:read', () => {
    expect(
      buildPluginTerminalMenuArgs({
        ...base,
        selection: 'hello',
        linkUrl: 'https://github.com/acme/app/pull/7'
      })
    ).toEqual({
      source: 'terminal',
      workspaceId: 'wt-1',
      paneKey: 'tab-1:leaf-1',
      terminalId: 'term_abc',
      selectionText: 'hello',
      linkUrl: 'https://github.com/acme/app/pull/7',
      cwd: '/home/me/repo'
    })
  })

  it('passes only identity without terminal:read', () => {
    expect(
      buildPluginTerminalMenuArgs({
        ...base,
        worktreeId: 'global-floating-terminal',
        terminalId: null,
        readsTerminal: false,
        selection: 'secret',
        linkUrl: 'https://example.com'
      })
    ).toEqual({ source: 'terminal', workspaceId: null, paneKey: 'tab-1:leaf-1' })
  })

  it('cuts long selections at 16384 units without splitting a surrogate pair', () => {
    const args = buildPluginTerminalMenuArgs({
      ...base,
      selection: `${'a'.repeat(16383)}😀tail`
    })
    expect(args.selectionText).toBe('a'.repeat(16383))
    expect(args.selectionTruncated).toBe(true)
  })

  it('drops blank selections and links that are not short http(s) URLs', () => {
    const args = (selection: string, linkUrl: string) =>
      buildPluginTerminalMenuArgs({ ...base, selection, linkUrl })
    expect(args('  \n', 'file:///etc/passwd')).not.toHaveProperty('selectionText')
    expect(args('', 'javascript:alert(1)')).not.toHaveProperty('linkUrl')
    expect(args('', `https://example.com/${'x'.repeat(2048)}`)).not.toHaveProperty('linkUrl')
  })
})
