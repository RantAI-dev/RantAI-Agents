export interface TransportToolCall {
  toolCallId: string
  toolName: string
  state: string
  args?: Record<string, unknown>
  output?: unknown
  errorText?: string
}

export type TransportToolCallMap = Map<string, TransportToolCall>

// Accumulator for reasoning chunks (reasoning-start/delta/end + legacy
// thinking/thinking-done events). Mutable shared state between the
// transport reducer / SSE handler and the parts builder in chat-workspace
// so the streaming ThinkingBox can read both the current text and the
// duration once the model finishes thinking.
export interface ReasoningState {
  content: string
  startedAt: number | null
  durationMs: number | null
}

export const createReasoningState = (): ReasoningState => ({
  content: "",
  startedAt: null,
  durationMs: null,
})
