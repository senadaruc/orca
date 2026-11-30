import { OrcaRuntimeWithSerializeAgentPromptSubmission } from './terminal/input/terminal-agent-status-and-submission'
import type { RuntimeTerminalPromptDelivery } from '../../shared/runtime-types'
import type {
  AgentPromptTurnStartEvidence,
  AgentPromptWaitTextCache
} from './terminal/input/agent-prompt-submission-verification'
import { verifyAgentPromptSubmission } from './terminal/input/agent-prompt-submission-verification'
import { AgentPromptRequestCorrelation } from './agent-prompt-request-correlation'
import { recognizeAgentProcess } from '../../shared/agent-status/process/agent-process-recognition'
import { readClaudeRateLimitPrompt } from '../../shared/claude-rate-limit-prompt'
import { hasDefaultClaudeMenuBindings } from '../claude/claude-rate-limit-keybindings'

export abstract class OrcaRuntimeWithAgentPromptRequestCorrelation extends OrcaRuntimeWithSerializeAgentPromptSubmission {
  private readonly agentPromptCorrelation = new AgentPromptRequestCorrelation()

  getTerminalPromptRequestBinding(handle: string): {
    ptyId: string
    processIncarnation: string
    generation: number
  } {
    const live = this.getLivePtyForHandle(handle)
    const ptyId = live?.pty.ptyId ?? this.getLiveLeafForHandle(handle).leaf.ptyId
    if (!ptyId) {
      throw new Error('terminal_not_writable')
    }
    const generation = this.getPtyLifecycleGeneration(ptyId)
    const incarnationId = live?.pty.incarnationId ?? this.ptysById.get(ptyId)?.incarnationId
    return {
      ptyId,
      processIncarnation: incarnationId ?? `${this.runtimeId}:${ptyId}:${generation}`,
      generation
    }
  }

  readCurrentClaudeRateLimitScreen(handle: string) {
    const binding = this.getTerminalPromptRequestBinding(handle)
    const { ptyId } = binding
    const screen = this.readCurrentClaudeRateLimitFrame(ptyId)
    return screen
      ? {
          binding,
          outputSequence: this.getPtyOutputSequence(ptyId),
          inputAt: this.terminalRunFacts.readLastDrivingInputAt(ptyId),
          prompt: readClaudeRateLimitPrompt(screen.lines)
        }
      : null
  }

  protected readCurrentClaudeRateLimitFrame(ptyId: string) {
    return this.providerSnapshotPreferredPtys.has(ptyId)
      ? this.readCurrentProviderVisibleState(ptyId)
      : this.readCaughtUpRuledScreen(ptyId)
  }

  async refreshClaudeRateLimitScreen(handle: string) {
    const binding = this.getTerminalPromptRequestBinding(handle)
    const { ptyId } = binding
    const controller = this.ptyController
    if (!controller) {
      return null
    }
    let process = await controller.getForegroundProcess(ptyId)
    if (!recognizeAgentProcess(process) && controller.confirmForegroundProcess) {
      process = await controller.confirmForegroundProcess(ptyId)
    }
    if (recognizeAgentProcess(process)?.agent !== 'claude' || this.ptyController !== controller) {
      return null
    }
    if (this.providerSnapshotPreferredPtys.has(ptyId)) {
      if (!this.readCurrentProviderVisibleState(ptyId)) {
        await this.captureProviderVisibleState(ptyId)
      }
    } else {
      await this.readCurrentTerminalWaitScreen(ptyId)
    }
    const fresh = this.readCurrentClaudeRateLimitScreen(handle)
    return fresh?.binding.ptyId === ptyId &&
      fresh.binding.processIncarnation === binding.processIncarnation &&
      fresh.binding.generation === binding.generation &&
      this.ptyController === controller
      ? fresh
      : null
  }

  async canSendClaudeRateLimitKeys(handle: string): Promise<boolean> {
    const paneKey = this.getPaneKeyForTerminalHandle(handle)
    const pty = this.getLivePtyForHandle(handle)?.pty
    if (!paneKey || !pty || pty.connectionId || pty.isWsl) {
      return false
    }
    const row = (this.getAgentStatusSnapshotFn?.() ?? [])
      .filter(
        (item) => item.paneKey === paneKey && item.agentType === 'claude' && !item.structuredHost
      )
      .sort((a, b) => b.receivedAt - a.receivedAt)[0]
    const transcriptPath = row?.providerSession?.transcriptPath
    return !!transcriptPath && hasDefaultClaudeMenuBindings(transcriptPath)
  }

  async observeTerminalAgentPrompt(
    handle: string,
    prompt: RuntimeTerminalPromptDelivery,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<RuntimeTerminalPromptDelivery> {
    const binding = this.getTerminalPromptRequestBinding(handle)
    if (
      binding.processIncarnation !== prompt.processIncarnation ||
      binding.generation !== prompt.generation
    ) {
      return { ...prompt, observation: 'incarnation_replaced' }
    }
    const waitTextCache: AgentPromptWaitTextCache = {}
    const baseline = this.getAgentPromptActivity(handle, binding.ptyId, waitTextCache)
    try {
      await verifyAgentPromptSubmission({
        baseline: {
          ...baseline,
          workingSequence: prompt.baselineWorkingSequence,
          ...(prompt.baselinePermissionSequence !== undefined
            ? { permissionSequence: prompt.baselinePermissionSequence }
            : {}),
          ...(prompt.baselineExplicitWorkingStartedAt !== undefined
            ? { explicitWorkingStartedAt: prompt.baselineExplicitWorkingStartedAt }
            : {})
        },
        readActivity: () => this.getAgentPromptActivity(handle, binding.ptyId, waitTextCache),
        acceptTurnStart: (evidence) =>
          this.acceptAgentPromptTurnStart(
            binding.ptyId,
            binding.generation,
            prompt.requestId,
            prompt.baselineWorkingSequence,
            prompt.baselineExplicitWorkingStartedAt ?? null,
            evidence
          ),
        // Old hosts omit the hook baseline, so their receipts retain title-only observation.
        allowHookEvidence: prompt.baselineExplicitWorkingStartedAt !== undefined,
        allowOutputEvidence: false,
        signal,
        timeoutMs
      })
      this.forgetAgentPromptRequest(binding.ptyId, binding.generation, prompt.requestId)
      return { ...prompt, stages: ['input_accepted', 'turn_started'], observation: 'supported' }
    } catch (error) {
      if (error instanceof Error && error.message === 'agent_prompt_stalled') {
        return prompt
      }
      if (error instanceof Error && error.message === 'agent_prompt_blocked') {
        this.forgetAgentPromptRequest(binding.ptyId, binding.generation, prompt.requestId)
        return { ...prompt, observation: 'permission' }
      }
      throw error
    }
  }

  protected registerAgentPromptRequest(
    ptyId: string,
    generation: number,
    requestId: string,
    baselineWorkingSequence: number,
    baselineExplicitWorkingStartedAt: number | null
  ): void {
    this.agentPromptCorrelation.register(ptyId, {
      generation,
      requestId,
      baselineWorkingSequence,
      baselineExplicitWorkingStartedAt
    })
  }

  protected forgetAgentPromptRequest(ptyId: string, generation: number, requestId: string): void {
    this.agentPromptCorrelation.forget(ptyId, generation, requestId)
  }

  protected acceptAgentPromptTurnStart(
    ptyId: string,
    generation: number,
    requestId: string,
    baselineWorkingSequence: number,
    baselineExplicitWorkingStartedAt: number | null,
    evidence: AgentPromptTurnStartEvidence
  ): boolean {
    return this.agentPromptCorrelation.acceptTurnStart(
      ptyId,
      generation,
      requestId,
      baselineWorkingSequence,
      baselineExplicitWorkingStartedAt,
      evidence
    )
  }

  protected clearAgentPromptCorrelationForPty(ptyId: string): void {
    this.agentPromptCorrelation.clearForPty(ptyId)
  }
}
