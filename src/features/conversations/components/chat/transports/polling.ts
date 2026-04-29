import type { TransportToolCallMap } from "./types"
import {
  reduceReasoningEvents,
  type ReasoningState,
} from "./reasoning"
import { createThinkTagParser, type ThinkTagParser } from "./think-tag-parser"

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
  /**
   * Per-stream parser map for synthetic <think>…</think> tag extraction.
   * When provided alongside `nativeReasoningSeen`, text-delta events flow
   * through the parser so non-reasoning models can still surface reasoning.
   */
  thinkParsers?: Map<string, ThinkTagParser>
  /**
   * Tracks message ids that have emitted native reasoning-start. When the
   * id is in this set, synthetic parsing is skipped — native takes precedence.
   */
  nativeReasoningSeen?: Set<string>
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
      case "reasoning-start": {
        const messageId = (evt.data.id as string | undefined) ?? fallbackId
        params.nativeReasoningSeen?.add(messageId)
        reasoning = reduceReasoningEvents(reasoning, {
          type: "reasoning-start",
          messageId,
          now: now(),
          source: "native",
        })
        break
      }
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
      case "text-delta": {
        const delta = (evt.data.delta as string) || ""
        if (!delta) break
        if (!params.thinkParsers || !params.nativeReasoningSeen) {
          // Caller didn't opt into synthetic parsing — preserve old behavior.
          nextAssistantContent += delta
          break
        }
        if (params.nativeReasoningSeen.has(params.assistantMessageId)) {
          nextAssistantContent += delta
          break
        }
        let parser = params.thinkParsers.get(params.assistantMessageId)
        if (!parser) {
          parser = createThinkTagParser()
          params.thinkParsers.set(params.assistantMessageId, parser)
        }
        // Apply parsed events IN ORDER (same correctness invariant
        // as the SSE side — see chat-workspace.tsx text-delta).
        const parsed = parser.feed(delta)
        for (const ev of parsed.events) {
          if (ev.type === "text") {
            nextAssistantContent += ev.chars
          } else if (ev.type === "reasoning-start") {
            reasoning = reduceReasoningEvents(reasoning, {
              type: "reasoning-start",
              messageId: params.assistantMessageId,
              now: now(),
              source: "synthetic",
            })
          } else if (ev.type === "reasoning-delta") {
            reasoning = reduceReasoningEvents(reasoning, {
              type: "reasoning-delta",
              messageId: params.assistantMessageId,
              delta: ev.chars,
            })
          } else {
            // reasoning-end
            reasoning = reduceReasoningEvents(reasoning, {
              type: "reasoning-end",
              messageId: params.assistantMessageId,
              now: now(),
            })
          }
        }
        break
      }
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
