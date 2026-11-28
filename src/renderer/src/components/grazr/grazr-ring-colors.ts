import type {
  GrazrCentreTone,
  GrazrSegmentState,
  GrazrWindowTone
} from '../../../../shared/grazr-rotation-view'

// Why: the tokens come from main.css and the usage chip's palette, so both themes read the same way.
export const ACCOUNT_OK_CLASS = 'text-status-success'
export const ACCOUNT_NEXT_CLASS = 'text-agent-question'
export const ACCOUNT_SPENT_CLASS = 'text-destructive'
export const ACCOUNT_MUTED_CLASS = 'text-muted-foreground'

// Why: Tailwind only emits classes written out in full, so each opacity variant is a literal string.
export const SEGMENT_CLASS: Record<GrazrSegmentState, string> = {
  active: 'text-status-success',
  ok: 'text-status-success/40',
  next: 'text-agent-question',
  spent: 'text-destructive/60',
  blocked: 'text-destructive',
  unknown: 'text-muted-foreground/20'
}

export const RING_FILL_CLASS = ACCOUNT_OK_CLASS

export const CENTRE_TONE_CLASS: Record<GrazrCentreTone, string> = {
  fine: ACCOUNT_OK_CLASS,
  warning: 'text-status-warning',
  spent: ACCOUNT_SPENT_CLASS,
  blocked: ACCOUNT_SPENT_CLASS,
  none: 'text-foreground'
}

// Why: one hue per rotation slot, as the plugin's panel, so a card matches its ring number and a swap keeps it.
const ACCOUNT_HUE_COUNT = 5
const ACCOUNT_HUE_TEXT_CLASS = [
  'text-grazr-account-1',
  'text-grazr-account-2',
  'text-grazr-account-3',
  'text-grazr-account-4',
  'text-grazr-account-5'
] as const

const hueSlot = (index: number): number => (index - 1) % ACCOUNT_HUE_COUNT

export const accountHueTextClass = (index: number): string => ACCOUNT_HUE_TEXT_CLASS[hueSlot(index)]

// Sets --grazr-hue, which a card's tint mixes from.
const ACCOUNT_HUE_VAR_CLASS = [
  '[--grazr-hue:var(--grazr-account-1)]',
  '[--grazr-hue:var(--grazr-account-2)]',
  '[--grazr-hue:var(--grazr-account-3)]',
  '[--grazr-hue:var(--grazr-account-4)]',
  '[--grazr-hue:var(--grazr-account-5)]'
] as const

export const accountHueVarClass = (index: number): string => ACCOUNT_HUE_VAR_CLASS[hueSlot(index)]

// The inner model rings: a muted track under a fill in the segment's own colour.
export const MODEL_RING_TRACK_CLASS = 'text-muted-foreground/20'

export const WINDOW_TEXT_CLASS: Record<GrazrWindowTone, string> = {
  fine: ACCOUNT_OK_CLASS,
  warning: 'text-status-warning',
  spent: ACCOUNT_SPENT_CLASS
}
