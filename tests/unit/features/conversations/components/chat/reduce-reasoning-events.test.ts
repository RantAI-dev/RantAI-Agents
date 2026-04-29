import { describe, it, expect } from "vitest"
import {
  reduceReasoningEvents,
  forceFinishReasoning,
  type ReasoningState,
} from "@/features/conversations/components/chat/transports/reasoning"

const empty = (): ReasoningState => new Map()

describe("reduceReasoningEvents", () => {
  it("creates a new entry on reasoning-start with the provided messageId and start timestamp", () => {
    const state = empty()
    const next = reduceReasoningEvents(state, {
      type: "reasoning-start",
      messageId: "m1",
      now: 1000,
    })
    expect(next.get("m1")).toEqual({ text: "", finished: false, startedAt: 1000 })
  })

  it("appends delta text on reasoning-delta", () => {
    let state = reduceReasoningEvents(empty(), { type: "reasoning-start", messageId: "m1", now: 1000 })
    state = reduceReasoningEvents(state, { type: "reasoning-delta", messageId: "m1", delta: "Hello " })
    state = reduceReasoningEvents(state, { type: "reasoning-delta", messageId: "m1", delta: "world" })
    expect(state.get("m1")?.text).toBe("Hello world")
  })

  it("ignores reasoning-delta when no prior reasoning-start (defensive)", () => {
    const state = reduceReasoningEvents(empty(), { type: "reasoning-delta", messageId: "m1", delta: "x" })
    expect(state.has("m1")).toBe(false)
  })

  it("marks finished and computes durationMs on reasoning-end", () => {
    let state = reduceReasoningEvents(empty(), { type: "reasoning-start", messageId: "m1", now: 1000 })
    state = reduceReasoningEvents(state, { type: "reasoning-delta", messageId: "m1", delta: "thought" })
    state = reduceReasoningEvents(state, { type: "reasoning-end", messageId: "m1", now: 1300 })
    expect(state.get("m1")).toEqual({
      text: "thought",
      finished: true,
      startedAt: 1000,
      durationMs: 300,
    })
  })

  it("forceFinishReasoning marks every in-flight entry finished using the provided now()", () => {
    let state = reduceReasoningEvents(empty(), { type: "reasoning-start", messageId: "m1", now: 1000 })
    state = reduceReasoningEvents(state, { type: "reasoning-start", messageId: "m2", now: 1100 })
    state = reduceReasoningEvents(state, { type: "reasoning-end", messageId: "m1", now: 1200 })
    const next = forceFinishReasoning(state, 1500)
    expect(next.get("m1")?.finished).toBe(true)
    expect(next.get("m1")?.durationMs).toBe(200) // already finished, untouched
    expect(next.get("m2")?.finished).toBe(true)
    expect(next.get("m2")?.durationMs).toBe(400) // 1500 - 1100
  })
})
