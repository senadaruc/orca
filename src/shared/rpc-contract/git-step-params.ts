import { z } from 'zod'
import { WorktreeSelector } from './git-params'
import {
  PLUGIN_GIT_MAX_ARGS,
  PLUGIN_GIT_MAX_ARG_CHARS,
  PLUGIN_GIT_MAX_STDIN_CHARS,
  PLUGIN_GIT_MAX_STEPS
} from '../plugins/workers/plugin-git-step-args'

export const GIT_STEP_MIN_TIMEOUT_MS = 1000
export const GIT_STEP_MAX_TIMEOUT_MS = 600_000

export const GitStepSchema = z.object({
  /** The subcommand first, then its arguments; never a shell string. */
  args: z.array(z.string().max(PLUGIN_GIT_MAX_ARG_CHARS)).min(1).max(PLUGIN_GIT_MAX_ARGS),
  stdin: z.string().max(PLUGIN_GIT_MAX_STDIN_CHARS).optional()
})

/** `git.runSteps`: allowlisted git steps run in order in the worktree, on this host. */
export const GitRunSteps = WorktreeSelector.extend({
  steps: z.array(GitStepSchema).min(1).max(PLUGIN_GIT_MAX_STEPS),
  /** Run the batch against a fresh index file this host makes and removes afterwards. */
  tempIndex: z.boolean().optional(),
  /** Per step. */
  timeoutMs: z.number().int().min(GIT_STEP_MIN_TIMEOUT_MS).max(GIT_STEP_MAX_TIMEOUT_MS).optional()
})
