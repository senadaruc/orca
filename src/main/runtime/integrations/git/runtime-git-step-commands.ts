import type { PluginGitStepBatchOutcome } from '../../../../shared/plugins/workers/plugin-git-step-args'
import { runPluginGitSteps } from '../../../git/plugin-git-step-batch'
import { assertRuntimeReadWslDistroRunning } from './runtime-wsl-background-read-gate'
import {
  localGitOptionsForTarget,
  requireLocalRuntimeGitRoute,
  type RuntimeGitCommandHost
} from './runtime-git-command-target'

export type RuntimeGitStepRequest = {
  steps: { args: string[]; stdin?: string }[]
  tempIndex?: boolean
  timeoutMs?: number
}

export class RuntimeGitStepCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  /** Allowlisted steps in the worktree's own folder, on the host that serves it. */
  async runRuntimeGitSteps(
    worktreeSelector: string,
    request: RuntimeGitStepRequest,
    signal?: AbortSignal
  ): Promise<PluginGitStepBatchOutcome> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    requireLocalRuntimeGitRoute(target)
    const { wslDistro } = localGitOptionsForTarget(target)
    // No person asked for this distro to start: a stopped one refuses, as background reads do.
    await assertRuntimeReadWslDistroRunning(target, wslDistro)
    return runPluginGitSteps({
      cwd: target.worktree.path,
      ...(wslDistro ? { wslDistro } : {}),
      steps: request.steps,
      ...(request.tempIndex ? { tempIndex: true } : {}),
      ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}),
      ...(signal ? { signal } : {})
    })
  }
}
