import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PLUGIN_HOST_API } from '../../../shared/plugins/workers/plugin-host-api'
import { structuredAgentSessionMessageSendMutation } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/structured-agent-session-mutation'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { PluginHostCallError } from './plugin-host-call-scope'
import { sessionRpc } from './plugin-host-session-method-bindings'
import { runtimeEffect } from './plugin-host-workspace-method-bindings'

const api = PLUGIN_HOST_API

export const sessionRefusalAnswer = z.object({ code: z.string(), message: z.string().optional() })
const fenceAnswer = z.object({
  page: z.object({ fence: z.number().optional() }).optional(),
  fence: z.number().optional()
})
const sendAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.object({ queued: z.unknown().optional() }) }),
  z.object({ ok: z.literal(false), refusal: sessionRefusalAnswer })
])

/** A refusal the agent-session host answered, with its code in the message. */
export function sessionRefusal(refusal: z.infer<typeof sessionRefusalAnswer>): PluginHostCallError {
  return new PluginHostCallError(
    refusal.code === 'agent_session_conflict' ? 'conflict' : 'action_failed',
    `${refusal.code}${refusal.message ? `: ${refusal.message}` : ''}`
  )
}

/** The chat's runtime fence as a client reads it: the newest history page carries it. */
async function sessionFence(
  services: PluginHostServices,
  sessionId: string,
  signal: AbortSignal | undefined
): Promise<number> {
  const answer = fenceAnswer.parse(
    await sessionRpc(services)(
      'agentSession.history',
      { sessionId, direction: 'tail', limit: 1 },
      signal ? { signal } : {}
    )
  )
  const fence = answer.page?.fence ?? answer.fence
  if (fence === undefined) {
    throw new PluginHostCallError('unavailable', 'this chat cannot take messages right now')
  }
  return fence
}

export const PLUGIN_SESSION_SEND_HANDLERS = {
  'sessions.send': bind(api['sessions.send'], async ({ sessionId, text }, ctx) => {
    const fence = await sessionFence(ctx.services, sessionId, ctx.scope.signal)
    const send = structuredAgentSessionMessageSendMutation({
      sessionId,
      clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
      expectedRuntimeFence: fence,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      // A plugin's message waits behind a running turn as a person's would.
      delivery: 'queue-if-active'
    })
    const answer = sendAnswer.parse(await runtimeEffect(ctx, 'agentSession.send', send))
    if (!answer.ok) {
      throw sessionRefusal(answer.refusal)
    }
    return {
      accepted: true as const,
      delivery: answer.value.queued === undefined ? ('sent' as const) : ('queued' as const)
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
