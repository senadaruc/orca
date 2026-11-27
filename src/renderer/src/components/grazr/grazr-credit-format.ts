import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { formatCurrencyAmount } from '../../../../shared/currency-format'

export const GRAZR_CONSOLE_BILLING_URL = 'https://console.anthropic.com/settings/billing'

// Why: the engine's renewal and empty-until dates are UTC days, so a local zone would shift them.
const DAY_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: 'UTC' }

export function formatCreditUsd(usd: number): string {
  return formatCurrencyAmount(usd, 'USD')
}

export function formatCreditDay(iso: string | null): string | null {
  if (iso === null || Number.isNaN(Date.parse(iso))) {
    return null
  }
  return uiDateTimeFormat(DAY_FORMAT).format(new Date(iso))
}

export function formatCreditAge(ageMs: number): string {
  return formatUiRelativeTime(-ageMs)
}

/** The day of the month an organization renews on, from its next renewal date. */
export function renewalDayOf(iso: string | null): string {
  return iso !== null && !Number.isNaN(Date.parse(iso)) ? String(new Date(iso).getUTCDate()) : ''
}

export function creditPercentLeft(remainingUsd: number, grantUsd: number): number {
  if (grantUsd <= 0) {
    return 0
  }
  return Math.min(100, Math.max(0, Math.round((remainingUsd / grantUsd) * 100)))
}

/** An amount as the engine takes it back from `org set`: no currency sign, no trailing zeros. */
export function creditAmountInput(usd: number): string {
  return String(Math.round(usd * 100) / 100)
}
