// @protected-copy: what API mode can charge, and the no-paid-credits attestation.
import { translate } from '@/i18n/i18n'

export const grazrApiModeCaveat = (): string =>
  translate(
    'grazr.dialog.credits.apiMode.caveat',
    "Anthropic's terms list the monthly credits for the API and headless runs. Whether they pay for interactive sessions is not confirmed: a session may be refused, or bill purchased credits if the organization has any."
  )

export const grazrApiModeLeftOut = (): string =>
  translate(
    'grazr.dialog.credits.apiMode.leftOut',
    'left out of API mode: not confirmed free of paid credits'
  )

export function grazrApiModeSkippedNote(labels: readonly string[]): string {
  return translate(
    'grazr.dialog.credits.apiMode.skipped',
    'Left out of API mode, not confirmed free of paid credits: {{labels}}',
    { labels: labels.join(', ') }
  )
}

export function grazrAddedUnattested(label: string): string {
  return translate(
    'grazr.dialog.credits.add.addedUnattested',
    'Added {{label}}, not confirmed free of paid credits, so API mode leaves it out. Once the Console shows no purchased credits and auto-reload off, use Confirm no paid credits… on its row.',
    { label }
  )
}

export const grazrApiModeAttestAction = (): string =>
  translate('grazr.dialog.credits.apiMode.attestAction', 'Confirm no paid credits…')

export const grazrApiModeRevokeAction = (): string =>
  translate(
    'grazr.dialog.credits.apiMode.revokeAction',
    'Withdraw the no-paid-credits confirmation'
  )

export function grazrApiModeAttestTitle(label: string): string {
  return translate(
    'grazr.dialog.credits.apiMode.attestTitle',
    'Confirm no paid credits for {{label}}',
    {
      label
    }
  )
}

export function grazrApiModeAttestStatement(label: string): string {
  return translate(
    'grazr.dialog.credits.apiMode.attestStatement',
    'In the Console, the organization {{label}} has no purchased credits and auto-reload is off, so nothing can be charged to it once its monthly credits are used up.',
    { label }
  )
}

export const grazrApiModeAttestEffect = (): string =>
  translate(
    'grazr.dialog.credits.apiMode.attestEffect',
    'API mode uses only organizations confirmed this way. Check the billing page first, and withdraw the confirmation if you buy credits or turn auto-reload on.'
  )

export const grazrApiModeAttestConfirm = (): string =>
  translate('grazr.dialog.credits.apiMode.attestConfirm', 'Confirm')
