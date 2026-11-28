import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { translate } from '@/i18n/i18n'
import { useScreenShareSessionStore } from '@/lib/screen-share/screen-share-session'
import { ScreenShareTargetNameLabel } from './ScreenShareTargetNameLabel'
import type { ScreenShareEndReason } from '../../../../shared/screen-share/screen-share-capture-types'

function endNotice(reason: ScreenShareEndReason): string {
  if (reason === 'pane-closed') {
    return translate('screenShare.ended.paneClosed', 'Sharing stopped: the pane was closed.')
  }
  if (reason === 'pane-changed') {
    return translate(
      'screenShare.ended.paneChanged',
      'Sharing stopped: the pane now shows something else.'
    )
  }
  return translate('screenShare.ended.sourceEnded', 'Sharing stopped.')
}

// The pill sits over the titlebar's drag region; without this, clicks would drag the window.
const NO_WINDOW_DRAG: React.CSSProperties & { WebkitAppRegion: 'no-drag' } = {
  WebkitAppRegion: 'no-drag'
}

/**
 * Always visible while a capture runs. Host DOM in the top layer, over the titlebar where no
 * plugin draws, above modals and fullscreen guests, in host-owned tokens a plugin theme cannot
 * restyle; plugin frames are clipped to their panes, so they cannot hide or cover it.
 */
export function ScreenShareActivePill(): React.JSX.Element | null {
  const capture = useScreenShareSessionStore((state) => state.capture)
  const targetName = useScreenShareSessionStore((state) => state.targetName)
  const lastEndReason = useScreenShareSessionStore((state) => state.lastEndReason)
  const pillRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (lastEndReason) {
      toast.message(endNotice(lastEndReason))
      useScreenShareSessionStore.setState({ lastEndReason: null })
    }
  }, [lastEndReason])

  useEffect(() => {
    const pill = pillRef.current
    if (!capture || !pill) {
      return
    }
    const raise = (): void => {
      // Re-entering the top layer puts it above an element that went fullscreen after it.
      if (pill.matches(':popover-open')) {
        pill.hidePopover()
      }
      pill.showPopover()
    }
    raise()
    document.addEventListener('fullscreenchange', raise)
    return () => {
      document.removeEventListener('fullscreenchange', raise)
      if (pill.isConnected && pill.matches(':popover-open')) {
        pill.hidePopover()
      }
    }
  }, [capture])

  if (!capture) {
    return null
  }
  // On body: the modal blur filters `.app-layout` children, top layer or not.
  return createPortal(
    <SecuritySurface>
      <div
        ref={pillRef}
        popover="manual"
        role="status"
        data-screen-share-pill=""
        className="pointer-events-auto fixed inset-auto top-1.5 left-1/2 m-0 flex h-6 -translate-x-1/2 items-center overflow-hidden gap-2 rounded-full border border-border bg-popover py-0 pr-0.5 pl-2.5 text-xs text-popover-foreground shadow-floating"
        style={NO_WINDOW_DRAG}
        // Radix modals disable body pointer events and dismiss on outside pointer-downs.
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-destructive" />
        <span className="shrink-0">{translate('screenShare.pill.sharing', 'Sharing')}</span>
        {targetName ? (
          <span className="max-w-64 min-w-0">
            <ScreenShareTargetNameLabel name={targetName} />
          </span>
        ) : null}
        <Button type="button" variant="outline" size="xs" onClick={capture.stop}>
          {translate('screenShare.pill.stop', 'Stop')}
        </Button>
      </div>
    </SecuritySurface>,
    document.body
  )
}
