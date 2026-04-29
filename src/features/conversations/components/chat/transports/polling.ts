import type { TransportToolCallMap } from "./types"
import {
  reduceReasoningEvents,
  type ReasoningState,
} from "./reasoning"

export interface EmployeePollEvent {
  seq: number
  type: string
  data: Record<string, unknown>
}

export function reduceEmployeePollEvents(params: {
  events: EmployeePollEvent[]
  assistantContent: string
  toolCalls: TransportToolCallMap
  reasoning: ReasoningState
  /**
   * Fallback messageId for reasoning events that don't carry an `id`. The
   * SSE / polling transports both bind reasoning to the in-flight assistant
   * message id when the runtime doesn't emit a stable part id.
   */
  assistantMessageId: string
  now?: () => number
}): {
  assistantContent: string
  receivedAgentDone: boolean
  reasoning: ReasoningState
} {
  let nextAssistantContent = params.assistantContent
  let receivedAgentDone = false
  let reasoning = params.reasoning
  const now = params.now ?? (() => Date.now())
  const fallbackId = params.assistantMessageId

  for (const evt of params.events) {
    switch (evt.type) {
      case "thinking":
      case "thinking-done":
        break
      case "reasoning-start":
        reasoning = reduceReasoningEvents(reasoning, {
          type: "reasoning-start",
          messageId: (evt.data.id as string | undefined) ?? fallbackId,
          now: now(),
        })
        break
      case "reasoning-delta": {
        const delta = (evt.data.delta as string) ?? ""
        if (delta) {
          reasoning = reduceReasoningEvents(reasoning, {
            type: "reasoning-delta",
            messageId: (evt.data.id as string | undefined) ?? fallbackId,
            delta,
          })
        }
        break
      }
      case "reasoning-end":
        reasoning = reduceReasoningEvents(reasoning, {
          type: "reasoning-end",
          messageId: (evt.data.id as string | undefined) ?? fallbackId,
          now: now(),
        })
        break
      case "text-delta":
        nextAssistantContent += (evt.data.delta as string) || ""
        break
      case "tool-input-start":
        params.toolCalls.set(evt.data.toolCallId as string, {
          toolCallId: evt.data.toolCallId as string,
          toolName: evt.data.toolName as string,
          state: "call",
        })
        break
      case "tool-input-available":
        if (params.toolCalls.has(evt.data.toolCallId as string)) {
          const tc = params.toolCalls.get(evt.data.toolCallId as string)!
          tc.args = evt.data.input as Record<string, unknown>
          tc.state = "call"
        }
        break
      case "tool-output-available": {
        const tc = params.toolCalls.get(evt.data.toolCallId as string)
        if (tc) {
          tc.output = evt.data.output
          tc.state = "result"
        }
        break
      }
      case "tool-output-error": {
        const tc = params.toolCalls.get(evt.data.toolCallId as string)
        if (tc) {
          tc.errorText = evt.data.errorText as string
          tc.state = "error"
        }
        break
      }
      case "error":
        nextAssistantContent += `Error: ${evt.data.message}`
        break
      case "agent-done":
        receivedAgentDone = true
        break
    }
  }

  return { assistantContent: nextAssistantContent, receivedAgentDone, reasoning }
}
