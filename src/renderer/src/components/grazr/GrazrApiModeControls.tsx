import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { translate } from '@/i18n/i18n'
import type { GrazrApiMode } from '../../../../shared/grazr-status-report'
import { grazrApiModeCaveat, grazrApiModeSkippedNote } from './grazr-api-mode-copy'

export type GrazrApiModeActions = {
  onTurnOn: () => void
  onTurnOff: () => void
  onNext: () => void
}

function exhaustedLine(apiMode: GrazrApiMode): string {
  return apiMode.on_exhausted === 'stop'
    ? translate(
        'grazr.dialog.credits.apiMode.whenUsedUpStop',
        'When all organizations are used up, sessions stop until one renews.'
      )
    : translate(
        'grazr.dialog.credits.apiMode.whenUsedUpSubscription',
        'When all organizations are used up, sessions return to the subscription accounts.'
      )
}

function ActiveLine({
  apiMode,
  busy,
  onNext
}: {
  apiMode: GrazrApiMode
  busy: boolean
  onNext: () => void
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="min-w-0 text-muted-foreground">
        {apiMode.active === null
          ? translate('grazr.dialog.credits.apiMode.noneActive', 'No organization is usable now')
          : translate('grazr.dialog.credits.apiMode.activeIs', 'Using {{label}}', {
              label: apiMode.active.label
            })}
        {apiMode.next !== null &&
          ` · ${translate('grazr.dialog.credits.apiMode.nextIs', 'next {{label}}', {
            label: apiMode.next.label
          })}`}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy || apiMode.next === null}
        onClick={onNext}
      >
        {translate('grazr.dialog.credits.apiMode.switchNext', 'Switch to next')}
      </Button>
    </div>
  )
}

// The host's API mode switch and what it is doing; apiMode null means the engine predates it.
export function GrazrApiModeControls({
  apiMode,
  hostLabel,
  busy,
  actions
}: {
  apiMode: GrazrApiMode | null
  /** Named when the pool spans several hosts, since API mode is each host's own. */
  hostLabel: string | null
  busy: boolean
  actions: GrazrApiModeActions
}): React.JSX.Element {
  const enabled = apiMode?.enabled === true
  const nothingToUse = apiMode !== null && !enabled && apiMode.next === null
  const skipped = apiMode?.skipped_unattested.map((entry) => entry.label) ?? []
  return (
    <div className="space-y-1.5">
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0">
          {hostLabel === null
            ? translate('grazr.dialog.credits.apiMode.switch', 'Use API credits in sessions')
            : translate(
                'grazr.dialog.credits.apiMode.switchOn',
                'Use API credits in sessions on {{host}}',
                { host: hostLabel }
              )}
        </span>
        <Switch
          checked={enabled}
          disabled={busy || apiMode === null || nothingToUse}
          onCheckedChange={(checked) => (checked ? actions.onTurnOn() : actions.onTurnOff())}
        />
      </label>
      {apiMode === null && (
        <p className="text-xs text-muted-foreground">
          {translate(
            'grazr.dialog.credits.apiMode.engineTooOld',
            'Update the engine on this host to use API credits in sessions'
          )}
        </p>
      )}
      {nothingToUse && (
        <p className="text-xs text-muted-foreground">
          {translate(
            'grazr.dialog.credits.apiMode.nothingToUse',
            'No organization on this host can take sessions now.'
          )}
        </p>
      )}
      {apiMode !== null && enabled && (
        <>
          <ActiveLine apiMode={apiMode} busy={busy} onNext={actions.onNext} />
          <p className="text-xs text-muted-foreground">
            {translate(
              'grazr.dialog.credits.apiMode.paused',
              'Subscription rotation is paused while API mode is on.'
            )}{' '}
            {exhaustedLine(apiMode)}{' '}
            {translate(
              'grazr.dialog.credits.apiMode.pickUp',
              'A running session picks up a new key within about a minute.'
            )}
          </p>
          {!apiMode.helper_installed && (
            <p className="text-xs text-status-warning-text">
              {translate(
                'grazr.dialog.credits.apiMode.helperMissing',
                "Claude's settings no longer ask grazr for the key. Turn API mode off and on again."
              )}
            </p>
          )}
        </>
      )}
      {skipped.length > 0 && (enabled || nothingToUse) && (
        <p className="text-xs text-status-warning-text">{grazrApiModeSkippedNote(skipped)}</p>
      )}
      {apiMode !== null && <p className="text-xs text-muted-foreground">{grazrApiModeCaveat()}</p>}
    </div>
  )
}
