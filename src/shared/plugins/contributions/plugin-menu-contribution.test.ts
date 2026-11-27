import { describe, expect, it } from 'vitest'
import { parsePluginManifest } from '../manifest/plugin-manifest'

function manifest(menus: unknown[], capabilities: unknown[] = [], engines = '>=1.4.253') {
  return {
    manifestVersion: 2,
    execution: 'trusted-worker',
    id: 'menu-demo',
    name: 'Menu demo',
    version: '1.0.0',
    engines: { orca: engines },
    main: 'main.mjs',
    contributes: { commands: [{ id: 'chat.share', title: 'Share' }], menus },
    capabilities
  }
}

function issues(raw: unknown): string {
  const parsed = parsePluginManifest(raw)
  return parsed.ok ? '' : parsed.error
}

describe('contributes.menus', () => {
  it('accepts a terminal item bound to its own command', () => {
    expect(
      issues(
        manifest(
          [{ location: 'terminal/context', command: 'chat.share', when: 'selection' }],
          [{ kind: 'terminal:read' }]
        )
      )
    ).toBe('')
  })

  it('refuses foreign commands, duplicates, unknown locations and an old engine floor', () => {
    expect(issues(manifest([{ location: 'terminal/context', command: 'other.cmd' }]))).toContain(
      'unknown contributed command: other.cmd'
    )
    expect(
      issues(
        manifest([
          { location: 'terminal/context', command: 'chat.share' },
          { location: 'terminal/context', command: 'chat.share', title: 'Again' }
        ])
      )
    ).toContain('duplicate menu item: chat.share in terminal/context')
    expect(issues(manifest([{ location: 'editor/context', command: 'chat.share' }]))).not.toBe('')
    expect(
      issues(manifest([{ location: 'terminal/context', command: 'chat.share' }], [], '>=1.4.252'))
    ).not.toBe('')
  })

  it('needs terminal:read for selection and link items only', () => {
    expect(
      issues(manifest([{ location: 'terminal/context', command: 'chat.share', when: 'link' }]))
    ).toContain('link requires the terminal:read capability')
    expect(
      issues(manifest([{ location: 'terminal/context', command: 'chat.share', when: 'always' }]))
    ).toBe('')
  })

  it('needs terminal:read for every link popover item and refuses selection there', () => {
    expect(issues(manifest([{ location: 'terminal/link', command: 'chat.share' }]))).toContain(
      'terminal/link requires the terminal:read capability'
    )
    expect(
      issues(
        manifest(
          [{ location: 'terminal/link', command: 'chat.share', when: 'selection' }],
          [{ kind: 'terminal:read' }]
        )
      )
    ).toContain('a terminal/link item has a link and never a selection')
    expect(
      issues(
        manifest(
          [
            { location: 'terminal/link', command: 'chat.share', when: 'link' },
            { location: 'terminal/context', command: 'chat.share' }
          ],
          [{ kind: 'terminal:read' }]
        )
      )
    ).toBe('')
  })

  it('takes primary only on one terminal/link item', () => {
    const read = [{ kind: 'terminal:read' }]
    expect(
      issues(
        manifest(
          [{ location: 'terminal/link', command: 'chat.share', primary: 'reviewLink' }],
          read
        )
      )
    ).toBe('')
    expect(
      issues(
        manifest(
          [{ location: 'terminal/context', command: 'chat.share', primary: 'reviewLink' }],
          read
        )
      )
    ).toContain('primary applies only to a terminal/link item')
    expect(
      issues(
        manifest([{ location: 'terminal/link', command: 'chat.share', primary: 'issueLink' }], read)
      )
    ).not.toBe('')
  })
})
