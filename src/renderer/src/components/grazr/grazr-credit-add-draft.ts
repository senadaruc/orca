import type { GrazrPoolAddRequest } from '../../../../shared/grazr-api-types'
import type { GrazrHostRef } from '../../../../shared/grazr-host'
import {
  GrazrPoolApiKeySchema,
  GrazrPoolGrantUsdSchema,
  GrazrPoolLabelSchema,
  GrazrPoolRenewsDaySchema
} from '../../../../shared/grazr-pool-fields'
import {
  grazrPlanLabel,
  isGrazrUltraPlan,
  type GrazrPlan,
  type GrazrStatusReport
} from '../../../../shared/grazr-status-report'

// The "Add organization" form as data: its fields, the defaults an account fills in, and the
// request it makes. The key lives here only while the form is open.

export const GRAZR_CONSOLE_KEYS_URL = 'https://platform.claude.com/settings/keys'

export type GrazrCreditAddDraft = {
  accountId: string | null
  label: string
  grant: string
  renewsDay: string
  key: string
  attested: boolean
  // A person's own edit stops the account filling the field in.
  labelEdited: boolean
  grantEdited: boolean
}

export type GrazrCreditAddAccount = {
  id: string
  name: string
  plan: GrazrPlan | null
  /** The label of the organization this account is linked to on that host. */
  linkedTo: string | null
}

export type GrazrCreditAddChange =
  | { field: 'account'; value: string | null }
  | { field: 'label' | 'grant' | 'renewsDay' | 'key'; value: string }
  | { field: 'attested'; value: boolean }

const LABEL_MAX = 40

/** A label from an account name: `senad.aruc@icloud.com` becomes `senad-aruc-icloud-com`. */
export function grazrPoolLabelFromAccount(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, LABEL_MAX)
    .replace(/-+$/, '')
}

/** The monthly credit a plan names, as orgs.default_grant: a Team plan's pooled amount varies. */
export function grazrPlanGrantDefault(plan: GrazrPlan | null): { grant: string; team: boolean } {
  if (plan === null) {
    return { grant: '', team: false }
  }
  if (isGrazrUltraPlan(plan)) {
    return { grant: '200', team: false }
  }
  if (plan.type === 'claude_team') {
    return { grant: '', team: true }
  }
  const text = [plan.type, plan.tier, plan.seat_tier].join(' ').toLowerCase()
  return { grant: text.includes('max') ? '100' : '', team: false }
}

export const grazrAccountPlanLabel = (account: GrazrCreditAddAccount): string | null =>
  account.plan === null ? null : grazrPlanLabel(account.plan)

export function grazrCreditAddAccounts(report: GrazrStatusReport): GrazrCreditAddAccount[] {
  const organizations = report.pool?.organizations ?? []
  return report.accounts.map((account) => ({
    id: account.id,
    name: account.name || account.id,
    plan: account.plan,
    linkedTo: organizations.find((o) => o.account_id === account.id)?.label ?? null
  }))
}

export function grazrCreditAddDraft(
  accounts: readonly GrazrCreditAddAccount[],
  today: Date
): GrazrCreditAddDraft {
  const blank: GrazrCreditAddDraft = {
    accountId: null,
    label: '',
    grant: '',
    renewsDay: String(today.getDate()),
    key: '',
    attested: false,
    labelEdited: false,
    grantEdited: false
  }
  const first = accounts.find((account) => account.linkedTo === null)
  return first
    ? applyGrazrCreditAddChange(blank, { field: 'account', value: first.id }, accounts)
    : blank
}

export function applyGrazrCreditAddChange(
  draft: GrazrCreditAddDraft,
  change: GrazrCreditAddChange,
  accounts: readonly GrazrCreditAddAccount[]
): GrazrCreditAddDraft {
  switch (change.field) {
    case 'account': {
      const account = accounts.find((candidate) => candidate.id === change.value) ?? null
      return {
        ...draft,
        accountId: account?.id ?? null,
        label: draft.labelEdited ? draft.label : grazrPoolLabelFromAccount(account?.name ?? ''),
        grant: draft.grantEdited ? draft.grant : grazrPlanGrantDefault(account?.plan ?? null).grant
      }
    }
    case 'label':
      return { ...draft, label: change.value, labelEdited: true }
    case 'grant':
      return { ...draft, grant: change.value, grantEdited: true }
    case 'renewsDay':
      return { ...draft, renewsDay: change.value }
    case 'key':
      return { ...draft, key: change.value }
    case 'attested':
      return { ...draft, attested: change.value }
  }
}

function numberOf(text: string, shape: RegExp): number | null {
  const trimmed = text.trim().replace(/^\$/, '')
  return shape.test(trimmed) ? Number(trimmed) : null
}

const grantOf = (text: string): number | null => {
  const value = numberOf(text, /^\d{1,6}(?:\.\d{1,2})?$/)
  return value !== null && GrazrPoolGrantUsdSchema.safeParse(value).success ? value : null
}

const dayOf = (text: string): number | null => {
  const value = numberOf(text, /^\d{1,2}$/)
  return value !== null && GrazrPoolRenewsDaySchema.safeParse(value).success ? value : null
}

/** A key the engine refuses by its prefix. Any other prefix is left to the engine. */
export function grazrKeyKindProblem(key: string): 'login-token' | 'admin-key' | null {
  const trimmed = key.trim()
  if (trimmed.startsWith('sk-ant-oat')) {
    return 'login-token'
  }
  return trimmed.startsWith('sk-ant-admin') ? 'admin-key' : null
}

export type GrazrCreditAddProblems = {
  label: 'invalid' | 'taken' | null
  grant: boolean
  renewsDay: boolean
  key: 'login-token' | 'admin-key' | 'invalid' | null
}

/** What is wrong with each field; an empty field is wrong without saying so. */
export function grazrCreditAddProblems(
  draft: GrazrCreditAddDraft,
  labels: ReadonlySet<string>
): GrazrCreditAddProblems & { ready: boolean } {
  const label = draft.label.trim()
  const labelProblem = labels.has(label)
    ? 'taken'
    : GrazrPoolLabelSchema.safeParse(label).success
      ? null
      : 'invalid'
  const keyProblem =
    grazrKeyKindProblem(draft.key) ??
    (GrazrPoolApiKeySchema.safeParse(draft.key).success ? null : 'invalid')
  const grant = grantOf(draft.grant) === null
  const renewsDay = dayOf(draft.renewsDay) === null
  return {
    label: labelProblem,
    grant,
    renewsDay,
    key: keyProblem,
    ready: labelProblem === null && keyProblem === null && !grant && !renewsDay
  }
}

export function grazrCreditAddRequest(
  host: GrazrHostRef,
  draft: GrazrCreditAddDraft,
  labels: ReadonlySet<string>
): GrazrPoolAddRequest | null {
  const grantUsd = grantOf(draft.grant)
  const renewsDay = dayOf(draft.renewsDay)
  if (!grazrCreditAddProblems(draft, labels).ready || grantUsd === null || renewsDay === null) {
    return null
  }
  return {
    host,
    label: draft.label.trim(),
    account: draft.accountId,
    grantUsd,
    renewsDay,
    attested: draft.attested,
    key: draft.key.trim()
  }
}
