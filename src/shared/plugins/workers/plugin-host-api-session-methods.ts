import { z } from 'zod'
import {
  AGENT_SESSION_HISTORY_DEFAULT_LIMIT,
  AGENT_SESSION_HISTORY_DIRECTIONS,
  AGENT_SESSION_HISTORY_MAX_LIMIT,
  AGENT_SESSION_ID_MAX_LENGTH
} from '../../agent-session/agent-session-wire'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** First release with `session:read`, `session:write`, `sessions.*` and `agent.session.changed`. */
export const PLUGIN_SESSIONS_SINCE = '1.4.254'

export const PLUGIN_SESSION_LIST_LIMIT = 500
/** Room under the 1 MiB a host call may answer; pages and lists shrink to fit it. */
export const PLUGIN_SESSION_ANSWER_MAX_BYTES = 768 * 1024
const ID_MAX = 1024
const TEXT_MAX = 512

const sessionId = z.string().min(1).max(AGENT_SESSION_ID_MAX_LENGTH)

/** A position in one session's journal; `sequence` 0 is before its first row. */
export const pluginSessionCursorSchema = z.strictObject({
  epoch: z.string().min(1).max(ID_MAX),
  sequence: z.number().int().min(0)
})

const sessionsListParams = z.strictObject({}).optional()
const sessionsListResult = z.object({
  /** Newest change first. */
  sessions: z
    .array(
      z.object({
        sessionId,
        /** `claude`, `codex`, ... */
        agent: z.string().max(64),
        /** The chat's name, Orca's or the user's; null while unnamed. */
        title: z.string().max(TEXT_MAX).nullable(),
        /** As Orca's session list shows it; null before the chat has a message. */
        status: z.enum(['working', 'attention', 'idle']).nullable(),
        /** `local`, `ssh:<target>`, ... */
        executionHostId: z.string().max(ID_MAX),
        wslDistro: z.string().max(TEXT_MAX).nullable(),
        /** The workspace the chat belongs to, as Orca records it. */
        workspaceId: z.string().max(ID_MAX * 4),
        workspaceKind: z.enum(['worktree', 'folder']),
        /** The folder the chat was started in, in the host's path syntax. */
        launchDirectory: z
          .string()
          .max(ID_MAX * 4)
          .optional(),
        /** The worktree's branch; absent for folders or when Orca has not resolved it. */
        branch: z.string().max(TEXT_MAX).optional(),
        /** The repository's remote, without credentials; absent when Orca does not know it. */
        remoteUrl: z
          .string()
          .max(ID_MAX * 2)
          .optional(),
        createdAt: z.number(),
        updatedAt: z.number()
      })
    )
    .max(PLUGIN_SESSION_LIST_LIMIT),
  /** More sessions exist than the list holds. */
  truncated: z.boolean()
})

const sessionsReadParams = z
  .strictObject({
    sessionId,
    /** `tail`: the newest items; `before`: older than `cursor`; `after`: what changed since
     *  `cursor`. Default: `after` with a cursor, else `tail`. */
    direction: z.enum(AGENT_SESSION_HISTORY_DIRECTIONS).optional(),
    cursor: pluginSessionCursorSchema.optional(),
    /** Journal rows to read; default 40. A large page comes back smaller. */
    limit: z.number().int().min(1).max(AGENT_SESSION_HISTORY_MAX_LIMIT).optional()
  })
  .refine(
    (params) => params.cursor !== undefined || (params.direction ?? 'tail') === 'tail',
    'cursor is required for before and after'
  )
const journalItem = z.looseObject({
  itemId: z.string(),
  revision: z.number(),
  sequence: z.number(),
  /** `message`, `tool-call`, `diff`, `plan`, `approval`, `question`, `status`, `turn`, ...; the
   *  other fields follow the kind. */
  body: z.looseObject({ kind: z.string() })
})
const sessionsReadResult = z.object({
  sessionId,
  direction: z.enum(AGENT_SESSION_HISTORY_DIRECTIONS),
  /** Current revisions, oldest first; an `after` page repeats an item each time it changes. */
  items: z.array(journalItem),
  /** Items an `after` page removed since `cursor`. */
  removedItemIds: z.array(z.string()),
  /** Pass to the next read in the same direction. */
  nextCursor: pluginSessionCursorSchema,
  /** The journal's head when read. */
  liveCursor: pluginSessionCursorSchema.optional(),
  hasOlder: z.boolean(),
  hasNewer: z.boolean(),
  /** Why `cursor` could not be read from (its epoch is gone, or it was compacted); the page is a
   *  fresh `tail` to restart from. */
  reset: z.string().max(TEXT_MAX).optional(),
  /** Text in some item was cut to fit the answer. */
  shortened: z.boolean()
})

/** Worker-only reads of Orca's structured agent chats on this host; spread into the host API table. */
export const PLUGIN_SESSION_METHODS_API = {
  'sessions.list': spec({
    summary: `Lists the agent chats this Orca's journal keeps, local and SSH, at most ${PLUGIN_SESSION_LIST_LIMIT}.`,
    since: 5,
    scope: 'any-workspace',
    capability: 'session:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: sessionsListParams,
    result: sessionsListResult
  }),
  'sessions.read': spec({
    summary: `Reads a page of an agent chat's journal, ${AGENT_SESSION_HISTORY_DEFAULT_LIMIT} rows by default; \`agent.session.changed\` names the cursor to read after.`,
    since: 5,
    scope: 'any-workspace',
    capability: 'session:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: sessionsReadParams,
    result: sessionsReadResult
  })
}
