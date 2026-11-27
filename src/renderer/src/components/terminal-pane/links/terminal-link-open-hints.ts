import {
  canSourceOwnerOpenInOrca,
  type HttpLinkActionDestinations
} from '@/lib/browser/navigation/http-link-destinations'
import type { HttpLinkSourceOwner } from '@/lib/browser/navigation/http-link-routing'
import type { LinkHandlerDeps } from './files/terminal-link-handlers'

export function isMacPlatform(): boolean {
  return navigator.userAgent.includes('Mac')
}

function terminalLinkActionHintPrefix(showActions: boolean): string {
  return showActions ? 'Click for actions, ' : ''
}

export function getTerminalFileOpenHint(showActions = true): string {
  const prefix = terminalLinkActionHintPrefix(showActions)
  return isMacPlatform()
    ? `${prefix}⌘+click to open, or ⇧⌘+click for default app`
    : `${prefix}Ctrl+click to open, or Shift+Ctrl+click for default app`
}

export function getTerminalOrcaFileOpenHint(showActions = true): string {
  const prefix = showActions ? 'Click for actions or ' : ''
  return isMacPlatform()
    ? `${prefix}⌘+click to open in Orca`
    : `${prefix}Ctrl+click to open in Orca`
}

// Why: Shift+modifier on a local HTML file always takes the other link-routing destination.
export function getTerminalHtmlFileOpenHint(
  destinations: HttpLinkActionDestinations,
  showActions = true
): string {
  return getTerminalUrlOpenHint({
    openLinksInApp: destinations.primary === 'orca',
    modifierInverts: true,
    showActions
  })
}

export type TerminalUrlOpenHintOptions = {
  openLinksInApp?: boolean
  modifierInverts?: boolean
  showActions?: boolean
  /** A merge request, pull request or issue Orca opens in its own view. */
  reviewItem?: boolean
  /** The title of a plugin item that takes the direct click from Orca. */
  pluginPrimaryTitle?: string
}

/** What takes a link's direct click in this pane: a plugin item, else Orca's own item view. */
export function primaryLinkHintOptions(
  deps: Pick<LinkHandlerDeps, 'pluginPrimaryLinkResolverFor' | 'resolveReviewItem'>,
  paneId: number,
  url: string | undefined
): Pick<TerminalUrlOpenHintOptions, 'pluginPrimaryTitle' | 'reviewItem'> {
  const pluginPrimaryTitle = url ? deps.pluginPrimaryLinkResolverFor?.(paneId)(url)?.label : ''
  return pluginPrimaryTitle
    ? { pluginPrimaryTitle }
    : { reviewItem: Boolean(url && deps.resolveReviewItem?.(url)) }
}

// Why: remote owners advertise Orca only when their existing browser route is eligible.
export function terminalUrlOpenHintOptionsFor(
  settings:
    | {
        openLinksInApp?: boolean
        openLinksInAppModifierInverts?: boolean
        activeRuntimeEnvironmentId?: string | null
      }
    | null
    | undefined,
  sourceOwner?: HttpLinkSourceOwner,
  canOpenOwnedBrowser = false
): TerminalUrlOpenHintOptions {
  const sourceCanOpenInOrca = sourceOwner
    ? canSourceOwnerOpenInOrca(sourceOwner, canOpenOwnedBrowser)
    : !settings?.activeRuntimeEnvironmentId?.trim()
  return {
    openLinksInApp: settings?.openLinksInApp === true,
    modifierInverts: settings?.openLinksInAppModifierInverts === true && sourceCanOpenInOrca
  }
}

// With inversion, Shift means the other destination; name the resolved one instead of always promising the system browser.
export function getTerminalUrlOpenHint(options: TerminalUrlOpenHintOptions = {}): string {
  const invertsToOrca = options.modifierInverts === true && options.openLinksInApp !== true
  const prefix = terminalLinkActionHintPrefix(options.showActions !== false)
  // Shift keeps the browser route the direct click took before a plugin or Orca's view claimed it.
  if (options.pluginPrimaryTitle) {
    return isMacPlatform()
      ? `${prefix}⌘+click for ${options.pluginPrimaryTitle}, or ⇧⌘+click for browser`
      : `${prefix}Ctrl+click for ${options.pluginPrimaryTitle}, or Shift+Ctrl+click for browser`
  }
  if (options.reviewItem) {
    return isMacPlatform()
      ? `${prefix}⌘+click to open in Orca, or ⇧⌘+click for browser`
      : `${prefix}Ctrl+click to open in Orca, or Shift+Ctrl+click for browser`
  }
  if (invertsToOrca) {
    return isMacPlatform()
      ? `${prefix}⌘+click to open, or ⇧⌘+click to open in Orca`
      : `${prefix}Ctrl+click to open, or Shift+Ctrl+click to open in Orca`
  }
  return isMacPlatform()
    ? `${prefix}⌘+click to open, or ⇧⌘+click for system browser`
    : `${prefix}Ctrl+click to open, or Shift+Ctrl+click for system browser`
}

export function getTerminalUrlSystemBrowserHint(): string {
  return isMacPlatform() ? '⇧⌘+click for system browser' : 'Shift+Ctrl+click for system browser'
}

// Invert the hint too when plain click already opens the system browser.
export function getTerminalUrlOrcaBrowserHint(): string {
  return isMacPlatform() ? '⇧⌘+click to open in Orca' : 'Shift+Ctrl+click to open in Orca'
}

export function getTerminalWorktreePathOpenHint(
  canOpenWithSystemDefault: boolean,
  showActions = true
): string {
  const prefix = terminalLinkActionHintPrefix(showActions)
  if (!canOpenWithSystemDefault) {
    const directPrefix = showActions ? 'Click for actions or ' : ''
    return isMacPlatform()
      ? `${directPrefix}⌘+click to switch workspace`
      : `${directPrefix}Ctrl+click to switch workspace`
  }

  return isMacPlatform()
    ? `${prefix}⌘+click to switch workspace, or ⇧⌘+click to open in Finder`
    : `${prefix}Ctrl+click to switch workspace, or Shift+Ctrl+click to open folder`
}
