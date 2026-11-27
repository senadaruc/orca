// Why: the status, the sync and the credit pool all re-read on one cadence, so the dialog never shows mixed ages.
export const GRAZR_DIALOG_POLL_MS = 60_000
