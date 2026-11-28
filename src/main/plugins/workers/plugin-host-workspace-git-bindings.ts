import { z } from 'zod'
import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import { checkPluginGitStep } from '../../../shared/plugins/workers/plugin-git-step-policy'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import { hostRpc, routePluginWorkspace } from './plugin-host-server-routing'

const api = PLUGIN_HOST_API
const DEFAULT_STEP_TIMEOUT_MS = 120_000
// Room for the server's own resolution and the answer on top of every step's limit.
const SERVER_CALL_SLACK_MS = 30_000

const stepsAnswer = z.object({
  steps: z.array(
    z.object({
      subcommand: z.string(),
      exitCode: z.number().int().nullable(),
      stdout: z.string(),
      stderr: z.string(),
      truncated: z.boolean(),
      timedOut: z.boolean()
    })
  ),
  completed: z.boolean()
})

/** Refusals the host that runs git gives before any step runs, with the code a plugin can act on. */
function gitStepFailure(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error)
  if (/^(?:git_step_refused|remote_not_configured):/.test(message)) {
    throw new PluginHostCallError('invalid_params', message)
  }
  if (/^(?:temp_index_unavailable|repo_config_refused):/.test(message)) {
    throw new PluginHostCallError('unavailable', message)
  }
  throw error
}

export const PLUGIN_WORKSPACE_GIT_HANDLERS = {
  'workspace.runGitSteps': bind(api['workspace.runGitSteps'], async (params, ctx) => {
    const tempIndex = params.tempIndex === true
    // Checked here as well as where git runs, so a refused batch reaches no host.
    params.steps.forEach((step, index) => {
      const verdict = checkPluginGitStep(step.args, { tempIndex })
      if (!verdict.ok) {
        throw new PluginHostCallError(
          'invalid_params',
          `git_step_refused: step ${index + 1}: ${verdict.reason}`
        )
      }
    })
    const { route, selector } = routePluginWorkspace(params.workspaceId)
    const stepTimeoutMs = params.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS
    ctx.scope.assertActive()
    const answer = await hostRpc(ctx.services, route)(
      'git.runSteps',
      {
        worktree: selector,
        steps: params.steps,
        ...(tempIndex ? { tempIndex: true } : {}),
        ...(params.timeoutMs ? { timeoutMs: params.timeoutMs } : {})
      },
      {
        ...(ctx.scope.signal ? { signal: ctx.scope.signal } : {}),
        beforeEffect: () => ctx.scope.assertActive(),
        ...(route.kind === 'server'
          ? { timeoutMs: params.steps.length * stepTimeoutMs + SERVER_CALL_SLACK_MS }
          : {})
      }
    ).catch(gitStepFailure)
    return stepsAnswer.parse(answer)
  })
} satisfies Record<string, BoundPluginHostMethod>
