import { translate } from '@/i18n/i18n'
import type { GrazrPoolOrganizationView } from '../../../../shared/grazr-pool-view'
import type { GrazrPoolState } from '../../../../shared/grazr-status-report'
import { formatCreditDay } from './grazr-credit-format'

export type GrazrCreditStateTone = 'default' | 'success' | 'warning' | 'destructive'

// Why: only the documented status tokens carry colour; states with no credit figure stay neutral.
const TONE: Record<GrazrPoolState, GrazrCreditStateTone> = {
  ready: 'success',
  low: 'warning',
  empty: 'destructive',
  overdrawn: 'destructive',
  no_key: 'default',
  disabled: 'default',
  unknown: 'default'
}

// Why: each key is written out so the localization extractor can see it.
export function grazrCreditStateLabel(
  organization: Pick<GrazrPoolOrganizationView, 'state' | 'emptyUntil'>
): string {
  switch (organization.state) {
    case 'ready':
      return translate('grazr.dialog.credits.state.ready', 'ready')
    case 'low':
      return translate('grazr.dialog.credits.state.low', 'low')
    case 'empty': {
      const until = formatCreditDay(organization.emptyUntil)
      return until === null
        ? translate('grazr.dialog.credits.state.empty', 'empty')
        : translate('grazr.dialog.credits.state.emptyUntil', 'empty until {{date}}', {
            date: until
          })
    }
    case 'overdrawn':
      return translate('grazr.dialog.credits.state.overdrawn', 'overdrawn')
    case 'no_key':
      return translate('grazr.dialog.credits.state.noKey', 'no key')
    case 'disabled':
      return translate('grazr.dialog.credits.state.disabled', 'disabled')
    case 'unknown':
      return translate('grazr.dialog.credits.state.unknown', 'unknown')
  }
}

// Why: a badge owns its colour, so state reads through the variant; the bar beside it carries the status tone.
const BADGE_VARIANT: Record<GrazrPoolState, 'default' | 'outline' | 'secondary' | 'destructive'> = {
  ready: 'default',
  low: 'outline',
  empty: 'destructive',
  overdrawn: 'destructive',
  no_key: 'secondary',
  disabled: 'secondary',
  unknown: 'secondary'
}

export const grazrCreditStateBadgeVariant = (state: GrazrPoolState) => BADGE_VARIANT[state]

export function grazrCreditStateTone(state: GrazrPoolState): GrazrCreditStateTone {
  return TONE[state]
}
