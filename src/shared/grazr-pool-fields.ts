import { z } from 'zod'

// What the engine's `org` verbs accept, checked in main before anything reaches a host.

/** The engine's label rule (orgs.LABEL). A leading dash is refused too: the engine would read
 *  `--all` or `-x` as a flag, and `org remove --all` removes every organization. */
export const GrazrPoolLabelSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/)
  .refine((label) => !label.startsWith('-'))

// Together, exactly the fields `org set` takes.
/** The same on every host of an organization: Orca sets them on each, and a merge spreads only
 *  this computer's. */
export const GRAZR_POOL_SHARED_FIELDS = ['grant', 'renews-day', 'remaining'] as const
/** Each host's own. */
export const GRAZR_POOL_HOST_FIELDS = ['reserve', 'account', 'empty', 'enabled', 'label'] as const
export type GrazrPoolSharedField = (typeof GRAZR_POOL_SHARED_FIELDS)[number]
export type GrazrPoolHostField = (typeof GRAZR_POOL_HOST_FIELDS)[number]

export const GRAZR_POOL_KEY_STORES = ['keychain', 'file'] as const
export type GrazrPoolKeyStore = (typeof GRAZR_POOL_KEY_STORES)[number]

// `12`, `12.5`, `$12.50`, as orgs.amount reads a typed amount.
const Amount = z.string().regex(/^\$?\d{1,9}(\.\d{1,6})?$/)
const OnOff = z.enum(['on', 'off'])

/** One `org set LABEL FIELD VALUE`, each field with the value the engine accepts for it. */
export const GrazrPoolSettingSchema = z.discriminatedUnion('field', [
  z.object({ field: z.literal('grant'), value: Amount }),
  z.object({ field: z.literal('reserve'), value: Amount }),
  z.object({ field: z.literal('remaining'), value: Amount }),
  z.object({
    field: z.literal('renews-day'),
    value: z.string().regex(/^(?:[1-9]|[12]\d|3[01])$/)
  }),
  // An enrolled account's name, id or number; `none` unlinks it.
  z.object({
    field: z.literal('account'),
    value: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[^\p{Cc}]+$/u)
  }),
  z.object({ field: z.literal('empty'), value: OnOff }),
  z.object({ field: z.literal('enabled'), value: OnOff }),
  z.object({ field: z.literal('label'), value: GrazrPoolLabelSchema })
])
export type GrazrPoolSetting = z.infer<typeof GrazrPoolSettingSchema>
