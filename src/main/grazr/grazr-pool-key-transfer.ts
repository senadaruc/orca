import { z } from 'zod'
import type {
  GrazrPoolImportedOrganization,
  GrazrPoolSendKeysRequest,
  GrazrPoolSendKeysResult,
  GrazrPoolTargetResult
} from '../../shared/grazr-api-types'
import { grazrHostKey, type GrazrHostRef } from '../../shared/grazr-host'
import { translateMain } from '../i18n/main-i18n'
import { grazrOrgArgs } from './grazr-engine-command'
import { grazrJsonReply } from './grazr-engine-outcome'
import type { GrazrKeyExport } from './grazr-engine-runner'
import {
  describeGrazrPoolError,
  grazrPoolFailure,
  grazrPoolReadiness,
  grazrPoolRefusalReason,
  grazrPoolRunFailure,
  grazrPoolStatusOf
} from './grazr-pool-failure'
import { redactGrazrKeys, type GrazrKeyDocument } from './grazr-pool-key-document'
import type { GrazrService } from './grazr-service'

// Moves organizations with their keys: `org export` on the source, its stdout piped in main
// memory into `org import --stdin` on each target. The document is zeroed once every import has
// read it; what comes back is the engines' parsed replies, with nothing of the document in them.

export type GrazrPoolKeyTransferDeps = {
  grazr: Pick<GrazrService, 'status' | 'onHost'>
}

const EXPORT_TIMEOUT_MS = 30_000
// A keychain write per organization can be slow, and a locked one waits on its refusal.
const IMPORT_TIMEOUT_MS = 60_000

const ImportReplySchema = z.union([
  z.object({
    ok: z.literal(true),
    organizations: z.array(
      z.object({
        label: z.string(),
        id: z.string(),
        result: z.enum(['created', 'updated', 'unchanged', 'skipped']),
        key_replaced: z.boolean().catch(false),
        renamed_from: z.string().nullable().catch(null),
        notes: z.array(z.string()).catch([])
      })
    )
  }),
  z.object({ ok: z.literal(false), error: z.string().catch('') })
])

const failure = grazrPoolFailure
const runFailure = grazrPoolRunFailure

const importedOf = (
  organizations: z.infer<typeof ImportReplySchema> & { ok: true }
): GrazrPoolImportedOrganization[] =>
  organizations.organizations.map((organization) => ({
    label: organization.label,
    id: organization.id,
    result: organization.result,
    keyReplaced: organization.key_replaced,
    renamedFrom: organization.renamed_from,
    notes: organization.notes.map(redactGrazrKeys)
  }))

async function importInto(
  deps: GrazrPoolKeyTransferDeps,
  host: GrazrHostRef,
  document: GrazrKeyDocument,
  request: GrazrPoolSendKeysRequest
): Promise<GrazrPoolTargetResult['outcome']> {
  const outcome = await deps.grazr.onHost(host, async (run) => {
    const result = await run.withInput(
      'org',
      grazrOrgArgs({ op: 'import', store: request.store ?? null }),
      document.bytesForStdin(),
      IMPORT_TIMEOUT_MS
    )
    const reply = ImportReplySchema.safeParse(grazrJsonReply(result.stdout))
    if (!reply.success) {
      return runFailure(
        run,
        result,
        translateMain('grazr.main.noImportReply', 'The engine printed no import reply.')
      )
    }
    return reply.data.ok
      ? { ok: true as const, organizations: importedOf(reply.data) }
      : failure(grazrPoolRefusalReason(reply.data.error), reply.data.error)
  })
  return outcome.ran ? outcome.value : failure(outcome.reason, outcome.message)
}

export async function sendGrazrPoolKeys(
  deps: GrazrPoolKeyTransferDeps,
  request: GrazrPoolSendKeysRequest
): Promise<GrazrPoolSendKeysResult> {
  const sourceKey = grazrHostKey(request.fromHost)
  const targets = [
    ...new Map(
      request.toHosts
        .filter((host) => grazrHostKey(host) !== sourceKey)
        .map((host) => [grazrHostKey(host), host])
    ).values()
  ]
  const [sourceStatus, ...targetStatuses] = await Promise.all(
    [request.fromHost, ...targets].map((host) => grazrPoolStatusOf(deps.grazr, host))
  )
  const checked = targets.map((host, index) => ({
    host,
    hostLabel: targetStatuses[index]?.label ?? grazrHostKey(host),
    unready: grazrPoolReadiness(targetStatuses[index] ?? null)
  }))
  const notSent = (): GrazrPoolTargetResult[] =>
    checked.map(({ host, hostLabel, unready }) => ({
      host,
      hostLabel,
      outcome:
        unready ??
        failure(
          'not-sent',
          translateMain('grazr.main.poolNotSent', 'Nothing was sent: the source exported nothing.')
        )
    }))

  const sourceUnready = grazrPoolReadiness(sourceStatus)
  if (sourceUnready !== null) {
    return { source: sourceUnready, targets: notSent() }
  }
  if (checked.every(({ unready }) => unready !== null)) {
    return { source: { ok: true, notes: [] }, targets: notSent() }
  }

  let exported: Extract<GrazrKeyExport, { kind: 'exported' }>
  try {
    const outcome = await deps.grazr.onHost(request.fromHost, (run) =>
      run.exportKeys(request.labels, EXPORT_TIMEOUT_MS).then((result) =>
        result.kind === 'exported'
          ? result
          : {
              kind: 'failed' as const,
              failure: runFailure(
                run,
                result.result,
                translateMain('grazr.main.poolNothingExported', 'The source exported nothing.')
              )
            }
      )
    )
    if (!outcome.ran) {
      const blocked = failure(outcome.reason, outcome.message)
      return { source: blocked, targets: notSent() }
    }
    if (outcome.value.kind === 'failed') {
      return { source: outcome.value.failure, targets: notSent() }
    }
    exported = outcome.value
  } catch (error) {
    const thrown = failure('refused', describeGrazrPoolError(error))
    return { source: thrown, targets: notSent() }
  }

  const { document } = exported
  try {
    const results = await Promise.all(
      checked.map(async ({ host, hostLabel, unready }): Promise<GrazrPoolTargetResult> => {
        if (unready !== null) {
          return { host, hostLabel, outcome: unready }
        }
        try {
          return { host, hostLabel, outcome: await importInto(deps, host, document, request) }
        } catch (error) {
          return { host, hostLabel, outcome: failure('refused', describeGrazrPoolError(error)) }
        }
      })
    )
    return { source: { ok: true, notes: exported.notes }, targets: results }
  } finally {
    document.zero()
  }
}
