import { defineFixture } from '../../component-fixtures/component-fixture'
import type { GrazrCreditAddAccount, GrazrCreditAddDraft } from './grazr-credit-add-draft'
import { GrazrCreditAddForm, type GrazrCreditAddFailure } from './GrazrCreditAddForm'

const noop = (): void => {}

const accounts: GrazrCreditAddAccount[] = [
  {
    id: 'senad',
    name: 'senad.aruc@icloud.com',
    plan: { type: 'claude_max', tier: 'default_claude_max_20x', seat_tier: null },
    linkedTo: null
  },
  {
    id: 'studio',
    name: 'studio@example.com',
    plan: { type: 'claude_max', tier: 'default_claude_max_5x', seat_tier: null },
    linkedTo: 'studio'
  }
]

const hosts = [
  { id: 'local', label: 'This Mac' },
  { id: 'ssh:build-box', label: 'build-box' }
]

const blank: GrazrCreditAddDraft = {
  accountId: null,
  label: '',
  grant: '',
  renewsDay: '28',
  key: '',
  attested: false,
  labelEdited: false,
  grantEdited: false
}

const filled: GrazrCreditAddDraft = {
  ...blank,
  accountId: 'senad',
  label: 'senad-aruc-icloud-com',
  grant: '200',
  renewsDay: '14',
  key: 'fixture-placeholder-not-a-key',
  attested: true
}

function fixture(draft: GrazrCreditAddDraft, failure: GrazrCreditAddFailure | null = null) {
  return defineFixture({
    render: () => (
      <GrazrCreditAddForm
        hosts={hosts}
        hostKey="local"
        onHostChange={noop}
        accounts={accounts}
        labels={new Set(['studio'])}
        draft={draft}
        onChange={noop}
        failure={failure}
        pending={false}
        onSubmit={noop}
        onClose={noop}
        onOpenKeysPage={noop}
      />
    )
  })
}

export const empty = fixture(blank)
export const filledValid = fixture(filled)
export const engineError = fixture(
  { ...filled, key: '' },
  {
    message: 'The engine on build-box cannot add an organization from Orca yet. Update it first.',
    notes: ['Use Update engine… in Claude Accounts for that host, then try again.']
  }
)
