import type { GrazrHostRef } from './grazr-host'
import type {
  GrazrPoolHostField,
  GrazrPoolKeyStore,
  GrazrPoolSharedField
} from './grazr-pool-fields'
import type { GrazrPoolView } from './grazr-pool-view'
import type {
  GrazrApiModeOnExhausted,
  GrazrPoolState,
  GrazrStatusReport
} from './grazr-status-report'
import type { GrazrSyncSnapshot } from './grazr-sync-types'

export type GrazrHostOutcome =
  | { kind: 'ok'; report: GrazrStatusReport; fetchedAt: number }
  | { kind: 'not-deployed' }
  | { kind: 'no-ssh-access' }
  | { kind: 'unsupported-platform' }
  | { kind: 'engine-error'; message: string }
  | { kind: 'unreachable'; message: string }

export type GrazrHostStatus = {
  host: GrazrHostRef
  label: string
  outcome: GrazrHostOutcome
  // True only when the host reports an engine version older than the bundled one.
  engineOutdated: boolean
  // Read only for a reachable host; null otherwise.
  bundledEngineVersion: string | null
}

export type GrazrActionResult =
  | { ok: true; message: string }
  | { ok: false; message: string; foreignOwner?: boolean }

export type GrazrNotice = {
  ts: string
  title: string
  body: string
}

export type GrazrApi = {
  status(host: GrazrHostRef): Promise<GrazrHostStatus>
  refresh(host: GrazrHostRef): Promise<GrazrActionResult>
  swap(host: GrazrHostRef, name?: string): Promise<GrazrActionResult>
  setEnabled(host: GrazrHostRef, enabled: boolean): Promise<GrazrActionResult>
  /** Writes the host's ACCOUNTS order, in that host's own account names. */
  setAccounts(host: GrazrHostRef, names: readonly string[]): Promise<GrazrActionResult>
  /** Unenrols an account on that host: grazr's saved login, token, pins and place in ACCOUNTS. */
  removeAccount(host: GrazrHostRef, name: string): Promise<GrazrActionResult>
  install(host: GrazrHostRef, force: boolean): Promise<GrazrActionResult>
  uninstall(host: GrazrHostRef): Promise<GrazrActionResult>
  deploy(host: GrazrHostRef): Promise<GrazrActionResult>
  /** The line a terminal tab runs on that host to enrol an account. */
  enrolCommand(host: GrazrHostRef): Promise<{ command: string } | { error: string }>
  drainNotices(host: GrazrHostRef): Promise<GrazrNotice[]>
}

/** The account sync across this computer and the hosts Orca reaches, kept by the main process. */
export type GrazrSyncApi = {
  syncState(): Promise<GrazrSyncSnapshot>
  syncSetEnabled(enabled: boolean): Promise<GrazrSyncSnapshot>
  syncApply(): Promise<GrazrSyncSnapshot>
  syncSetIncluded(deviceKey: string, included: boolean): Promise<GrazrSyncSnapshot>
  /** One round now, after an action that may have changed a host. */
  syncKick(): Promise<void>
  onSyncStateChanged(callback: (snapshot: GrazrSyncSnapshot) => void): () => void
}

/** A host's own field on that host, by its label; a shared field on every host that has the
 *  organization (GrazrPoolOrganizationView.key), since a merge spreads only this computer's. */
export type GrazrPoolSetRequest =
  | { scope: 'host'; host: GrazrHostRef; label: string; field: GrazrPoolHostField; value: string }
  | { scope: 'all'; organizationKey: string; field: GrazrPoolSharedField; value: string }

/** One host by its own label, or every host that has the organization (GrazrPoolOrganizationView.key). */
export type GrazrPoolRemoveRequest =
  | { scope: 'host'; host: GrazrHostRef; label: string }
  | { scope: 'all'; organizationKey: string }

export type GrazrPoolHostActionResult = {
  host: GrazrHostRef
  hostLabel: string
  label: string
  result: GrazrActionResult
}

export type GrazrPoolSendKeysRequest = {
  fromHost: GrazrHostRef
  toHosts: GrazrHostRef[]
  /** The source host's labels. */
  labels: string[] | 'all'
  /** Where the targets keep the keys; the engine's own store when left out. */
  store?: GrazrPoolKeyStore
}

/** engine-too-old: the host's engine predates the pool, or the verb asked of it. keychain-locked: the keychain would not
 *  take the key (usual over ssh), so the file store is the way. no-keychain: --store keychain on a
 *  host without one. not-sent: the source exported nothing, so this target got nothing. */
export type GrazrPoolTransferFailureReason =
  | 'engine-too-old'
  | 'keychain-locked'
  | 'no-keychain'
  | 'no-ssh-access'
  | 'unsupported-platform'
  | 'not-deployed'
  | 'unreachable'
  | 'refused'
  | 'not-sent'

export type GrazrPoolTransferFailure = {
  ok: false
  reason: GrazrPoolTransferFailureReason
  message: string
}

export type GrazrPoolImportedOrganization = {
  label: string
  id: string
  result: 'created' | 'updated' | 'unchanged' | 'skipped'
  keyReplaced: boolean
  renamedFrom: string | null
  notes: string[]
}

export type GrazrPoolTargetResult = {
  host: GrazrHostRef
  hostLabel: string
  outcome: { ok: true; organizations: GrazrPoolImportedOrganization[] } | GrazrPoolTransferFailure
}

/** Never carries a key: the engines' replies, parsed, and their refusals with keys redacted. */
export type GrazrPoolSendKeysResult = {
  /** notes: what the source left out, such as an organization whose key is not on it. */
  source: { ok: true; notes: string[] } | GrazrPoolTransferFailure
  targets: GrazrPoolTargetResult[]
}

/** `org add --stdin` on one host. The key crosses to main in this request alone, and reaches the
 *  engine on its stdin; nothing sent back carries it. */
export type GrazrPoolAddRequest = {
  host: GrazrHostRef
  label: string
  /** An enrolled account's id on that host; null leaves the organization unlinked. */
  account: string | null
  grantUsd: number
  renewsDay: number
  /** The person confirmed the organization has no purchased credits and auto-reload is off. */
  attested: boolean
  key: string
}

/** attested: what the engine recorded, not what was asked, so an add left unconfirmed is said. */
export type GrazrPoolAddResult =
  | { ok: true; label: string; state: GrazrPoolState; attested: boolean }
  | GrazrPoolTransferFailure

/** API mode on one host: interactive sessions on the pool's keys. on and off are `api-mode`;
 *  use, next and attest are `org use`, `org next` and `org set LABEL attested`, by that host's label. */
export type GrazrApiModeRequest =
  | {
      op: 'on'
      host: GrazrHostRef
      onExhausted: GrazrApiModeOnExhausted
      allowUnattested: boolean
    }
  | { op: 'off'; host: GrazrHostRef }
  | { op: 'use'; host: GrazrHostRef; label: string }
  | { op: 'next'; host: GrazrHostRef }
  | { op: 'attest'; host: GrazrHostRef; label: string; attested: boolean }

/** lines: what the engine said it did; warnings: what it said to look at. */
export type GrazrApiModeResult =
  | { ok: true; lines: string[]; warnings: string[] }
  | GrazrPoolTransferFailure

/** The API credit pool across every host, kept by the main process. */
export type GrazrPoolApi = {
  poolGet(): Promise<GrazrPoolView>
  poolSet(request: GrazrPoolSetRequest): Promise<GrazrPoolHostActionResult[]>
  poolRemove(request: GrazrPoolRemoveRequest): Promise<GrazrPoolHostActionResult[]>
  poolSendKeys(request: GrazrPoolSendKeysRequest): Promise<GrazrPoolSendKeysResult>
  poolAdd(request: GrazrPoolAddRequest): Promise<GrazrPoolAddResult>
  poolApiMode(request: GrazrApiModeRequest): Promise<GrazrApiModeResult>
  /** Installs the `grazr` command on that host, for `grazr run`. */
  poolCliInstall(host: GrazrHostRef): Promise<GrazrActionResult>
}
