import { z } from 'zod'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'
import {
  PLUGIN_GIT_MAX_ARGS,
  PLUGIN_GIT_MAX_ARG_CHARS,
  PLUGIN_GIT_MAX_STDIN_CHARS,
  PLUGIN_GIT_MAX_STEPS
} from './plugin-git-step-args'
import {
  GIT_STEP_MAX_TIMEOUT_MS,
  GIT_STEP_MIN_TIMEOUT_MS
} from '../../rpc-contract/git-step-params'

const runGitStepsParams = z.strictObject({
  /** A `workspace.list` id: a workspace on this machine or on a paired Orca server. */
  workspaceId: z.string().min(1).max(4096),
  steps: z
    .array(
      z.strictObject({
        /** The git subcommand first (`status`, `push`, ...), then its arguments; no shell. */
        args: z.array(z.string().max(PLUGIN_GIT_MAX_ARG_CHARS)).min(1).max(PLUGIN_GIT_MAX_ARGS),
        stdin: z.string().max(PLUGIN_GIT_MAX_STDIN_CHARS).optional()
      })
    )
    .min(1)
    .max(PLUGIN_GIT_MAX_STEPS),
  /** Run every step against a fresh index (`GIT_INDEX_FILE`) on the workspace's host, removed
   *  afterwards, so the workspace's own index is never written. `read-tree` and `add` need it. */
  tempIndex: z.boolean().optional(),
  /** Each step's limit; default 120 000. */
  timeoutMs: z.number().int().min(GIT_STEP_MIN_TIMEOUT_MS).max(GIT_STEP_MAX_TIMEOUT_MS).optional()
})

const runGitStepsResult = z.object({
  /** One per step that ran, in order; the batch stops at the first that fails. */
  steps: z.array(
    z.object({
      subcommand: z.string(),
      /** Null when git was stopped: it timed out, or wrote more than Orca keeps. */
      exitCode: z.number().int().nullable(),
      stdout: z.string(),
      stderr: z.string(),
      /** Output was cut to fit the answer (512 KiB of stdout per batch, 16 KiB of stderr per step). */
      truncated: z.boolean(),
      timedOut: z.boolean()
    })
  ),
  /** Every step ran and exited 0. */
  completed: z.boolean()
})

/** Worker-only git in a workspace, wherever it lives; spread into the host API table. */
export const PLUGIN_WORKSPACE_GIT_API = {
  'workspace.runGitSteps': spec({
    summary:
      "Runs git steps in a workspace's folder on the host that owns it (this machine, WSL or a paired Orca server over SSH), in order, stopping at the first that fails. Only allowlisted subcommands and arguments run: reads, a temporary-index capture (`read-tree`, `add`, `write-tree`, `commit-tree`), `fetch` of a commit or handover ref into `refs/handover/*`, `push` of a commit to `refs/handover/*` or `refs/heads/handover/*` (or `push <remote> :<ref>` deleting one such ref), `update-ref -d` of a `refs/handover/*` ref, `restore --worktree`, and `config --get` of remote, branch and user keys. Paths stay inside the workspace, no hook runs, URLs in any output come back without credentials, and a repository whose own config names an SSH command, credential helper or filter is refused. Audit-logged with the subcommands only.",
    since: 5,
    scope: 'any-workspace',
    capability: 'workspace:git',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: runGitStepsParams,
    result: runGitStepsResult
  })
}
