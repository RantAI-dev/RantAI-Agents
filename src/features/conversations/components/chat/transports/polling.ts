import type { ReasoningState, TransportToolCallMap } from "./types"

export interface EmployeePollEvent {
  seq: number
  type: string
  data: Record<string, unknown>
}

export function reduceEmployeePollEvents(params: {
  events: EmployeePollEvent[]
  assistantContent: string
  toolCalls: TransportToolCallMap
  reasoningState: ReasoningState
}): { assistantContent: string; receivedAgentDone: boolean } {
  let nextAssistantContent = params.assistantContent
  let receivedAgentDone = false

  for (const evt of params.events) {
    switch (evt.type) {
      case "thinking":
      case "reasoning-start":
        // Mark the start of a reasoning block for duration tracking.
        // First-event-wins so concatenated blocks share one wall-clock window.
        if (params.reasoningState.startedAt === null) {
          params.reasoningState.startedAt = Date.now()
        }
        break
      case "reasoning-delta":
        if (params.reasoningState.startedAt === null) {
          params.reasoningState.startedAt = Date.now()
        }
        params.reasoningState.content += (evt.data.delta as string) || ""
        break
      case "thinking-done":
      case "reasoning-end":
        // Last-end-wins for total elapsed time across multiple think blocks
        // separated by tool calls or text.
        if (params.reasoningState.startedAt !== null) {
          params.reasoningState.durationMs =
            Date.now() - params.reasoningState.startedAt
        }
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

  return { assistantContent: nextAssistantContent, receivedAgentDone }
}
