import { defineMethod } from '../../../core'
import { GitRunSteps } from '../../../../../../shared/rpc-contract/git-step-params'

export const GIT_STEP_METHODS = [
  defineMethod({
    // Why workspace: it runs git as this host's user, as a terminal in the workspace could.
    name: 'git.runSteps',
    permission: 'workspace',
    params: GitRunSteps,
    handler: async (params, { runtime, signal }) =>
      runtime.runRuntimeGitSteps(
        params.worktree,
        {
          steps: params.steps,
          ...(params.tempIndex ? { tempIndex: true } : {}),
          ...(params.timeoutMs ? { timeoutMs: params.timeoutMs } : {})
        },
        signal
      )
  })
]
