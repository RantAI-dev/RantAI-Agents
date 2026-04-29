/**
 * Pure reducer for AI SDK v6 reasoning stream events. Used by both the SSE
 * transport (chat-workspace.tsx) and the polling transport (polling.ts) so
 * the two transports stay in lockstep without each having to re-implement
 * the same state machine.
 */

/**
 * Where the reasoning chars came from. "native" = the model emitted
 * reasoning_content via the provider channel (DeepSeek R1, Claude :thinking,
 * o1/gpt-5, etc.). "synthetic" = the client-side <think>…</think> parser
 * extracted them from the text-delta stream because the assistant has
 * thinkingDisplay === "always" set. Surfaced in the UI so the user knows
 * when synthetic mode is active for cost awareness.
 */
export type ReasoningSource = "native" | "synthetic"

export interface ReasoningEntry {
  text: string
  finished: boolean
  startedAt: number
  durationMs?: number
  source?: ReasoningSource
}

/**
 * Wire/storage shape for reasoning that persists across history reload.
 * Distinct from `ReasoningEntry` (which carries live state like `finished`
 * and `startedAt` — those are stream-time only and not persisted).
 */
export interface PersistedReasoning {
  text: string
  durationMs: number
  source?: ReasoningSource
}

export type ReasoningState = Map<string, ReasoningEntry>

export type ReasoningEvent =
  | { type: "reasoning-start"; messageId: string; now: number; source?: ReasoningSource }
  | { type: "reasoning-delta"; messageId: string; delta: string }
  | { type: "reasoning-end"; messageId: string; now: number }

export function reduceReasoningEvents(state: ReasoningState, event: ReasoningEvent): ReasoningState {
  const next = new Map(state)
  switch (event.type) {
    case "reasoning-start":
      next.set(event.messageId, {
        text: "",
        finished: false,
        startedAt: event.now,
        source: event.source,
      })
      return next
    case "reasoning-delta": {
      const entry = next.get(event.messageId)
      if (!entry) return state // defensive: ignore stray deltas
      next.set(event.messageId, { ...entry, text: entry.text + event.delta })
      return next
    }
    case "reasoning-end": {
      const entry = next.get(event.messageId)
      if (!entry) return state
      next.set(event.messageId, {
        ...entry,
        finished: true,
        durationMs: event.now - entry.startedAt,
      })
      return next
    }
  }
}

/**
 * Called when the parent stream terminates (success, abort, error). Marks
 * any reasoning entries that never received `reasoning-end` as finished
 * with a duration computed from the current time. Already-finished entries
 * are untouched.
 */
export function forceFinishReasoning(state: ReasoningState, now: number): ReasoningState {
  const next = new Map(state)
  for (const [id, entry] of next) {
    if (!entry.finished) {
      next.set(id, { ...entry, finished: true, durationMs: now - entry.startedAt })
    }
  }
  return next
}
