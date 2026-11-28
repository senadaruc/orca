import { Progress } from '@/components/ui/progress'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type { GrazrWindowBar, GrazrWindowTone } from '../../../../shared/grazr-rotation-view'
import { WINDOW_TEXT_CLASS } from './grazr-ring-colors'

const BAR_TONE: Record<GrazrWindowTone, 'success' | 'warning' | 'destructive'> = {
  fine: 'success',
  warning: 'warning',
  spent: 'destructive'
}

// The plugin's list face: per window its label, what is left and when it resets, over a full-width bar.
export function GrazrWindowBars({ windows }: { windows: GrazrWindowBar[] }): React.JSX.Element {
  return (
    <ul className="space-y-1.5">
      {windows.map((window) => {
        const left = translate('grazr.dialog.windowLeft', '{{percent}}% left', {
          percent: window.left
        })
        return (
          <li
            key={window.label}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-xs"
          >
            <span className="truncate">{window.label}</span>
            <span className={cn('text-right tabular-nums', WINDOW_TEXT_CLASS[window.tone])}>
              {left}
            </span>
            <span className="text-right whitespace-nowrap text-muted-foreground">
              {window.resetText}
            </span>
            <Progress
              value={Math.max(0, Math.min(100, window.left))}
              tone={BAR_TONE[window.tone]}
              className="col-span-full h-1.5"
              aria-label={`${window.label} ${left}`}
            />
          </li>
        )
      })}
    </ul>
  )
}
