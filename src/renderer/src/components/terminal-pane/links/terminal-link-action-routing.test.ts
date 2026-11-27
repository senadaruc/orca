import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  registerHttpLinkStoreAccessor,
  registerWorkspaceHttpLinkBrowserOpener
} from '@/lib/browser/navigation/http-link-routing'
import {
  closeTerminalLinkActionRequest,
  requestTerminalLinkAction,
  type TerminalLinkActionContext,
  type TerminalLinkActionRequest
} from './terminal-link-action-request'
import { handleOscLink } from './terminal-osc-link-routing'
import { handleTerminalHttpLink } from './http/terminal-url-link-hit-testing'

const openUrl = vi.fn()
const createBrowserTab = vi.fn()
const setActiveWorktree = vi.fn()
const openRuntimeBrowserTab = vi.fn((): Promise<string | null> => Promise.resolve(null))

function plainEvent(): MouseEvent {
  return {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    clientX: 40,
    clientY: 60,
    preventDefault: vi.fn()
  } as unknown as MouseEvent
}

function middleEvent(): MouseEvent {
  const event = plainEvent()
  Object.defineProperty(event, 'button', { value: 1 })
  return event
}

function actionContext(request = vi.fn()): TerminalLinkActionContext {
  return {
    paneId: 7,
    pointerGesture: { canRequestAction: () => true, dispose: vi.fn() },
    claimPtyMouse: vi.fn(() => true),
    request,
    focusTerminal: vi.fn()
  }
}

beforeEach(() => {
  vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
  vi.stubGlobal('window', { api: { shell: { openUrl } } })
  registerHttpLinkStoreAccessor(() => ({
    settings: { openLinksInApp: false },
    setActiveWorktree,
    createBrowserTab
  }))
  registerWorkspaceHttpLinkBrowserOpener(openRuntimeBrowserTab)
})

afterEach(() => {
  registerWorkspaceHttpLinkBrowserOpener(null)
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('terminal link action routing', () => {
  it('keeps a replacement request when the previous popover dismisses', () => {
    const first = { destination: 'https://first.example' } as TerminalLinkActionRequest
    const second = { destination: 'https://second.example' } as TerminalLinkActionRequest

    expect(closeTerminalLinkActionRequest(second, first)).toBe(second)
    expect(closeTerminalLinkActionRequest(first, first)).toBeNull()
  })

  it('claims PTY mouse ownership only after the pointer gesture is eligible', () => {
    const claimPtyMouse = vi.fn(() => true)
    const request = vi.fn()
    const context = actionContext(request)
    context.claimPtyMouse = claimPtyMouse

    expect(
      requestTerminalLinkAction(plainEvent(), context, {
        destination: 'https://example.com',
        kind: 'url',
        primary: { label: 'Open', run: vi.fn() }
      })
    ).toBe(true)
    expect(claimPtyMouse).toHaveBeenCalledOnce()
    expect(claimPtyMouse.mock.invocationCallOrder[0]).toBeLessThan(
      request.mock.invocationCallOrder[0]
    )
  })

  it('opens the primary destination directly when plain-click mode is enabled', () => {
    const request = vi.fn()
    const run = vi.fn()
    const context = actionContext(request)
    context.plainClickBehavior = 'open'

    expect(
      requestTerminalLinkAction(plainEvent(), context, {
        destination: 'https://example.com',
        kind: 'url',
        primary: { label: 'Open', run }
      })
    ).toBe(true)
    expect(run).toHaveBeenCalledOnce()
    expect(request).not.toHaveBeenCalled()
  })

  it('leaves disabled plain clicks with the terminal while middle click remains enabled', () => {
    const context = actionContext()
    context.plainClickBehavior = 'none'
    context.middleClickBehavior = 'open'
    const event = plainEvent()
    const run = vi.fn()

    expect(
      requestTerminalLinkAction(event, context, {
        destination: 'https://example.com',
        kind: 'url',
        primary: { label: 'Open', run }
      })
    ).toBe(false)
    expect(context.claimPtyMouse).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(context.request).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('keeps middle click available when plain clicks stay with the terminal', () => {
    const run = vi.fn()
    const context = actionContext()
    context.plainClickBehavior = 'none'
    context.middleClickBehavior = 'open'
    expect(
      requestTerminalLinkAction(middleEvent(), context, {
        destination: 'https://example.com',
        kind: 'url',
        primary: { label: 'Open', run }
      })
    ).toBe(true)
    expect(run).toHaveBeenCalledOnce()
  })

  it('leaves PTY mouse ownership with an ineligible pointer gesture', () => {
    const context = actionContext()
    context.pointerGesture.canRequestAction = () => false

    expect(
      requestTerminalLinkAction(plainEvent(), context, {
        destination: 'https://example.com',
        kind: 'url',
        primary: { label: 'Open', run: vi.fn() }
      })
    ).toBe(false)
    expect(context.claimPtyMouse).not.toHaveBeenCalled()
    expect(context.request).not.toHaveBeenCalled()
  })

  it('leaves the action closed when the child already owns the gesture', () => {
    const context = actionContext()
    context.claimPtyMouse = vi.fn(() => false)

    expect(
      requestTerminalLinkAction(plainEvent(), context, {
        destination: 'https://example.com',
        kind: 'url',
        primary: { label: 'Open', run: vi.fn() }
      })
    ).toBe(false)
    expect(context.request).not.toHaveBeenCalled()
  })

  it('routes an explicit Orca Browser action to the owning runtime', () => {
    const request = vi.fn()

    handleTerminalHttpLink('https://example.com/path', plainEvent(), {
      worktreeId: 'wt-1',
      sourceOwner: { kind: 'runtime', runtimeEnvironmentId: 'env-1' },
      linkActionContext: actionContext(request),
      actionDestinations: { primary: 'system', alternate: 'orca' }
    })

    request.mock.calls[0][0].primary.run()
    expect(openUrl).toHaveBeenCalledWith('https://example.com/path')
    request.mock.calls[0][0].alternate.run()
    expect(openRuntimeBrowserTab).toHaveBeenCalledWith({
      workspaceId: 'wt-1',
      url: 'https://example.com/path',
      intent: { kind: 'url' },
      linkContext: { linkIntent: null, canReveal: expect.any(Function) },
      expectedRuntimeEnvironmentId: 'env-1'
    })
    expect(createBrowserTab).not.toHaveBeenCalled()
  })

  it('routes an explicit Orca Browser action through the owning SSH workspace', () => {
    const request = vi.fn()
    const url = 'http://0.0.0.0:8000/'

    handleTerminalHttpLink(url, plainEvent(), {
      worktreeId: 'wt-1',
      sourceOwner: { kind: 'ssh', connectionId: 'ssh-1' },
      linkActionContext: actionContext(request),
      actionDestinations: { primary: 'system', alternate: 'orca' }
    })

    request.mock.calls[0][0].alternate.run()
    expect(openRuntimeBrowserTab).toHaveBeenCalledWith({
      workspaceId: 'wt-1',
      url,
      intent: { kind: 'url' },
      linkContext: { linkIntent: null, canReveal: expect.any(Function) },
      expectedSshConnectionId: 'ssh-1'
    })
    expect(createBrowserTab).not.toHaveBeenCalled()
    expect(openUrl).not.toHaveBeenCalled()
  })

  it('uses Shift+modifier for the alternate local destination', () => {
    const event = { ...plainEvent(), metaKey: true, shiftKey: true }

    handleTerminalHttpLink('https://example.com/path', event, {
      worktreeId: 'wt-1',
      actionDestinations: { primary: 'system', alternate: 'orca' }
    })

    expect(openRuntimeBrowserTab).toHaveBeenCalledWith({
      workspaceId: 'wt-1',
      url: 'https://example.com/path',
      intent: { kind: 'url' },
      linkContext: { linkIntent: null, canReveal: expect.any(Function) }
    })
    expect(openUrl).not.toHaveBeenCalled()
  })

  it('keeps Shift+modifier on the only capability-backed destination', () => {
    const event = { ...plainEvent(), metaKey: true, shiftKey: true }

    handleTerminalHttpLink('https://example.com/path', event, {
      worktreeId: 'wt-1',
      sourceOwner: { kind: 'runtime', runtimeEnvironmentId: 'env-1' },
      actionDestinations: { primary: 'system' }
    })

    expect(openUrl).toHaveBeenCalledWith('https://example.com/path')
    expect(openRuntimeBrowserTab).not.toHaveBeenCalled()
  })

  it('offers Open in Orca first only for links Orca can open itself', () => {
    const mergeRequest = 'https://gitlab.com/acme/app/-/merge_requests/2935'
    const labelsFor = (url: string): string[] => {
      const request = vi.fn<(shown: TerminalLinkActionRequest) => void>()
      handleTerminalHttpLink(url, plainEvent(), {
        worktreeId: 'wt-1',
        linkActionContext: actionContext(request),
        actionDestinations: { primary: 'system', alternate: 'orca' },
        resolveReviewItem: (candidate) =>
          candidate === mergeRequest ? () => Promise.resolve(true) : null
      })
      const shown = request.mock.calls[0][0]
      return [shown.primary, shown.alternate, ...(shown.secondaryActions ?? [])].flatMap(
        (action) => (action ? [action.label] : [])
      )
    }

    expect(labelsFor(mergeRequest)).toEqual(['Open in Orca', 'System Browser', 'Orca Browser'])
    expect(labelsFor('https://example.com/path')).toEqual(['System Browser', 'Orca Browser'])
  })

  it('opens a review item in Orca on the direct click and in the browser with Shift', () => {
    const url = 'https://gitlab.com/acme/app/-/merge_requests/2935'
    const openInOrca = vi.fn(() => Promise.resolve(true))
    const deps = {
      worktreeId: 'wt-1',
      actionDestinations: { primary: 'system', alternate: 'orca' } as const,
      resolveReviewItem: () => openInOrca
    }

    handleTerminalHttpLink(url, { ...plainEvent(), metaKey: true }, deps)
    expect(openInOrca).toHaveBeenCalledOnce()
    expect(openUrl).not.toHaveBeenCalled()

    handleTerminalHttpLink(url, { ...plainEvent(), metaKey: true, shiftKey: true }, deps)
    expect(openInOrca).toHaveBeenCalledOnce()
    expect(openUrl).toHaveBeenCalledWith(url)
  })

  it('lets a plugin primary item replace Open in Orca for its link and its direct click', () => {
    const url = 'https://gitlab.com/acme/app/-/merge_requests/2935'
    const runPlugin = vi.fn()
    const openInOrca = vi.fn(() => Promise.resolve(true))
    const request = vi.fn<(shown: TerminalLinkActionRequest) => void>()
    const deps = {
      worktreeId: 'wt-1',
      linkActionContext: actionContext(request),
      actionDestinations: { primary: 'system', alternate: 'orca' } as const,
      resolveReviewItem: () => openInOrca,
      resolvePluginPrimaryLink: () => ({
        key: 'acme.git/terminal/link/open',
        plugin: true,
        label: 'Open in Git Control',
        run: runPlugin
      })
    }

    handleTerminalHttpLink(url, plainEvent(), deps)
    const shown = request.mock.calls[0][0]
    expect(
      [shown.primary, shown.alternate, ...(shown.secondaryActions ?? [])].map((a) => a?.label)
    ).toEqual(['Open in Git Control', 'System Browser', 'Orca Browser'])
    expect(shown.pluginPrimaryKey).toBe('acme.git/terminal/link/open')

    handleTerminalHttpLink(url, { ...plainEvent(), metaKey: true }, deps)
    expect(runPlugin).toHaveBeenCalledOnce()
    handleTerminalHttpLink(url, { ...plainEvent(), metaKey: true, shiftKey: true }, deps)
    expect(runPlugin).toHaveBeenCalledOnce()
    expect(openUrl).toHaveBeenCalledWith(url)
    expect(openInOrca).not.toHaveBeenCalled()
  })

  it('falls back to the browser when Orca cannot open the review item', async () => {
    const url = 'https://gitlab.com/acme/app/-/issues/41'
    const request = vi.fn()

    handleTerminalHttpLink(url, plainEvent(), {
      worktreeId: 'wt-1',
      linkActionContext: actionContext(request),
      actionDestinations: { primary: 'system', alternate: 'orca' },
      resolveReviewItem: () => () => Promise.resolve(false)
    })
    await request.mock.calls[0][0].primary.run()

    expect(openUrl).toHaveBeenCalledWith(url)
  })

  it('shows the raw OSC 8 file URI but copies its resolved path', () => {
    const request = vi.fn()

    handleOscLink('file:///repo/my%20file.ts#L4', plainEvent(), {
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      startupCwd: '/repo',
      linkActionContext: actionContext(request)
    })

    expect(request.mock.calls[0][0]).toMatchObject({
      destination: 'file:///repo/my%20file.ts#L4',
      copyValue: '/repo/my file.ts',
      kind: 'file'
    })
  })
})
