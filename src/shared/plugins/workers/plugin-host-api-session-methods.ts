import { z } from 'zod'
import {
  AGENT_SESSION_HISTORY_DEFAULT_LIMIT,
  AGENT_SESSION_HISTORY_DIRECTIONS,
  AGENT_SESSION_HISTORY_MAX_LIMIT,
  AGENT_SESSION_ID_MAX_LENGTH
} from '../../agent-session/agent-session-wire'
import { measureUtf8ByteLength } from '../../utf8-byte-limits'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** First release with `session:read`, `session:write`, `sessions.*` and `agent.session.changed`. */
export const PLUGIN_SESSIONS_SINCE = '1.4.254'

export const PLUGIN_SESSION_LIST_LIMIT = 500
/** Room under the 1 MiB a host call may answer; pages and lists shrink to fit it. */
export const PLUGIN_SESSION_ANSWER_MAX_BYTES = 768 * 1024
/** One `sessions.send` message, in UTF-8 bytes. */
export const PLUGIN_SESSION_SEND_TEXT_MAX_BYTES = 32 * 1024
/** A sanitised Claude transcript, exported or imported, in bytes. */
export const PLUGIN_SESSION_TRANSCRIPT_MAX_BYTES = 25 * 1024 * 1024
export const PLUGIN_SESSION_BRIEF_MAX_CHARS = 64 * 1024
/** Why `sessions.exportBundle` answered `transcript: null`. */
export const PLUGIN_SESSION_TRANSCRIPT_UNAVAILABLE = [
  'not_requested',
  'not_claude',
  'remote_host',
  'not_found',
  'too_large',
  'unreadable'
] as const
const ID_MAX = 1024
const TEXT_MAX = 512
const PATH_MAX = 4096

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
        /** `local`, `ssh:<target>`, or `runtime:<server>` for a paired Orca server's chat, whose
         *  `sessionId` and `workspaceId` then carry the server too. */
        executionHostId: z.string().max(ID_MAX),
        wslDistro: z.string().max(TEXT_MAX).nullable(),
        /** The workspace the chat belongs to, as `workspace.list` names it (`identity:...` for a
         *  worktree it lists); Orca's own record id when it lists none. */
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
  truncated: z.boolean(),
  /** Paired servers (`runtime:<server>`) that were down or did not answer in time. */
  unreachableHosts: z.array(z.string().max(ID_MAX)).optional()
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

const sessionsSendParams = z.strictObject({
  sessionId,
  text: z
    .string()
    .min(1)
    .refine(
      (text) =>
        !measureUtf8ByteLength(text, { stopAfterBytes: PLUGIN_SESSION_SEND_TEXT_MAX_BYTES })
          .exceededLimit,
      `text is over ${PLUGIN_SESSION_SEND_TEXT_MAX_BYTES / 1024} KiB`
    )
})
const sessionsSendResult = z.object({
  accepted: z.literal(true),
  /** `queued`: the chat was busy and holds it as its next message; `sent`: it went to the agent. */
  delivery: z.enum(['sent', 'queued'])
})

const sessionsExportParams = z.strictObject({
  sessionId,
  /** Also write a sanitised copy of the Claude chat's transcript, wherever it ran, into this
   *  plugin's transfer folder on this machine. Default false. */
  includeTranscript: z.boolean().optional()
})
const sessionsExportResult = z.object({
  /** Orca's hand-off excerpt of the chat: its latest messages and tool evidence, bounded. */
  brief: z.string().max(PLUGIN_SESSION_BRIEF_MAX_CHARS),
  session: z.object({
    agent: z.string().max(64),
    title: z.string().max(TEXT_MAX).nullable(),
    executionHostId: z.string().max(ID_MAX),
    launchDirectory: z.string().max(PATH_MAX).optional(),
    branch: z.string().max(TEXT_MAX).optional(),
    remoteUrl: z
      .string()
      .max(ID_MAX * 2)
      .optional(),
    /** The Claude Code version the transcript last recorded. */
    claudeCodeVersion: z.string().max(64).optional()
  }),
  /** The sanitised copy: no account or organisation ids, no spend. */
  transcript: z
    .object({
      /** Absolute, inside `sessions.transferDirectory`; pass it to `sessions.importAndOpen`. */
      path: z.string().max(PATH_MAX),
      bytes: z.number().int().min(0),
      /** The Claude session id and working folder the transcript names, for the importer. */
      sourceSessionId: z.string().max(TEXT_MAX),
      sourceCwd: z.string().max(PATH_MAX)
    })
    .nullable(),
  transcriptUnavailable: z.enum(PLUGIN_SESSION_TRANSCRIPT_UNAVAILABLE).optional()
})

const sessionsTransferDirectoryResult = z.object({
  /** This plugin's own folder for transcripts it exports or receives; only files here import. */
  path: z.string().max(PATH_MAX)
})

const sessionsImportParams = z
  .strictObject({
    /** A `workspace.list` id. */
    workspaceId: z
      .string()
      .min(1)
      .max(ID_MAX * 4),
    /** A transcript inside `sessions.transferDirectory`, as `sessions.exportBundle` wrote it. */
    transcriptPath: z.string().min(1).max(PATH_MAX).optional(),
    sourceCwd: z.string().min(1).max(PATH_MAX).optional(),
    sourceSessionId: z.string().min(1).max(TEXT_MAX).optional(),
    /** Placed in the new chat's composer, never sent. */
    brief: z.string().max(PLUGIN_SESSION_BRIEF_MAX_CHARS),
    title: z.string().min(1).max(TEXT_MAX).optional(),
    /** The agent of a fresh chat; default `claude`. A transcript always resumes in Claude. */
    agent: z.string().min(1).max(64).optional()
  })
  .refine(
    (params) =>
      params.transcriptPath === undefined ||
      (params.sourceCwd !== undefined && params.sourceSessionId !== undefined),
    'transcriptPath needs sourceCwd and sourceSessionId'
  )
  .refine(
    (params) => params.transcriptPath === undefined || (params.agent ?? 'claude') === 'claude',
    'a transcript resumes in claude only'
  )
const sessionsImportResult = z.object({
  sessionId,
  /** The chat continues the imported conversation; false for a fresh chat. */
  resumed: z.boolean(),
  /** The brief waits in the chat's composer, unsent. */
  draftPlaced: z.boolean(),
  /** The brief, when Orca could not place it. */
  brief: z.string().max(PLUGIN_SESSION_BRIEF_MAX_CHARS).optional()
})

/** Worker-only reads of Orca's structured agent chats on this host; spread into the host API table. */
export const PLUGIN_SESSION_METHODS_API = {
  'sessions.list': spec({
    summary: `Lists the agent chats this Orca's journal keeps and those of every paired Orca server that answers within 5 seconds, newest first, at most ${PLUGIN_SESSION_LIST_LIMIT}. \`agent.session.changed\` fires for this machine's chats only.`,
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
  }),
  'sessions.send': spec({
    summary: `Sends a message to an agent chat as if typed there, queued behind a running turn; at most ${PLUGIN_SESSION_SEND_TEXT_MAX_BYTES / 1024} KiB. Audit-logged without its text.`,
    since: 5,
    scope: 'any-workspace',
    capability: 'session:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: sessionsSendParams,
    result: sessionsSendResult
  }),
  'sessions.exportBundle': spec({
    summary:
      "Hands a chat over: Orca's excerpt of it, who and where it ran, and, for a Claude chat on this machine or a paired Orca server, a copy of its transcript without account ids or spend, written to `sessions.transferDirectory` on this machine (25 MiB at most).",
    since: 5,
    scope: 'any-workspace',
    capability: 'session:read',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: sessionsExportParams,
    result: sessionsExportResult
  }),
  'sessions.transferDirectory': spec({
    summary:
      "This plugin's folder for chat transcripts: `sessions.exportBundle` writes there, and `sessions.importAndOpen` reads only from there.",
    since: 5,
    scope: 'plugin-private',
    capability: 'session:write',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: z.strictObject({}).optional(),
    result: sessionsTransferDirectoryResult
  }),
  'sessions.importAndOpen': spec({
    summary:
      'Opens a handed-over chat in a workspace: resumes an exported Claude transcript under a new id with its paths moved to the workspace, written under the Claude account home of the host that owns it (this machine or a paired Orca server), or starts a fresh chat, and leaves the brief unsent in its composer.',
    since: 5,
    scope: 'any-workspace',
    capability: 'session:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: sessionsImportParams,
    result: sessionsImportResult
  })
}
