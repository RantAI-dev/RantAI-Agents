import { describe, it, expect } from "vitest"
import {
  createThinkTagParser,
  type ThinkTagParser,
  type ParseEvent,
} from "@/features/conversations/components/chat/transports/think-tag-parser"

// Helper: collapse adjacent text/reasoning-delta events into a single string for
// easier assertions. The parser MAY emit multiple consecutive same-type events
// (one per char in the worst case); tests should be tolerant of either.
function summarize(events: ParseEvent[]): {
  text: string
  reasoning: string
  transitions: string[]
} {
  let text = ""
  let reasoning = ""
  const transitions: string[] = []
  for (const e of events) {
    if (e.type === "text") text += e.chars
    else if (e.type === "reasoning-delta") reasoning += e.chars
    else transitions.push(e.type)
  }
  return { text, reasoning, transitions }
}

describe("createThinkTagParser", () => {
  it("forwards plain text outside any tag", () => {
    const p = createThinkTagParser()
    const s = summarize(p.feed("Hello world").events)
    expect(s.text).toBe("Hello world")
    expect(s.reasoning).toBe("")
    expect(s.transitions).toEqual([])
  })

  it("emits 'reasoning-start' then delta on entering <think>", () => {
    const p = createThinkTagParser()
    const r = p.feed("<think>thought")
    // ORDERED: start MUST come before delta
    expect(r.events[0]).toEqual({ type: "reasoning-start" })
    expect(r.events[r.events.length - 1].type).toBe("reasoning-delta")
    const s = summarize(r.events)
    expect(s.reasoning).toBe("thought")
    expect(s.transitions).toEqual(["reasoning-start"])
  })

  it("emits start, delta, end IN ORDER on a complete <think>...</think> block in one chunk", () => {
    const p = createThinkTagParser()
    const r = p.feed("<think>thinking</think>answer")
    // Ordering MUST be: start, delta('thinking'), end, text('answer')
    const types = r.events.map((e) => e.type)
    const startIdx = types.indexOf("reasoning-start")
    const endIdx = types.indexOf("reasoning-end")
    const deltaIdx = types.indexOf("reasoning-delta")
    const textIdx = types.indexOf("text")
    expect(startIdx).toBeGreaterThanOrEqual(0)
    expect(deltaIdx).toBeGreaterThan(startIdx)
    expect(endIdx).toBeGreaterThan(deltaIdx)
    expect(textIdx).toBeGreaterThan(endIdx)
    const s = summarize(r.events)
    expect(s.reasoning).toBe("thinking")
    expect(s.text).toBe("answer")
  })

  it("emits delta('world'), end, text('response') IN ORDER when chunk straddles end-of-think", () => {
    const p = createThinkTagParser()
    p.feed("<think>hello") // state INSIDE, reasoning so far = 'hello'
    const r = p.feed(" world</think>response")
    // The CRITICAL ordering test — naive concatenation API would emit
    // end before delta(' world'), causing durationMs to be computed
    // before the final reasoning chars are appended.
    const types = r.events.map((e) => e.type)
    const deltaIdx = types.indexOf("reasoning-delta")
    const endIdx = types.indexOf("reasoning-end")
    const textIdx = types.indexOf("text")
    expect(deltaIdx).toBeGreaterThanOrEqual(0)
    expect(endIdx).toBeGreaterThan(deltaIdx) // delta MUST precede end
    expect(textIdx).toBeGreaterThan(endIdx)  // text MUST follow end
    const s = summarize(r.events)
    expect(s.reasoning).toBe(" world")
    expect(s.text).toBe("response")
  })

  it("handles markers split across chunks", () => {
    const p = createThinkTagParser()
    const r1 = p.feed("<thi")
    expect(r1.events).toEqual([])

    const r2 = p.feed("nk>thought</thi")
    const s2 = summarize(r2.events)
    expect(s2.transitions).toEqual(["reasoning-start"])
    expect(s2.reasoning).toBe("thought")

    const r3 = p.feed("nk>final")
    const s3 = summarize(r3.events)
    expect(s3.transitions).toEqual(["reasoning-end"])
    expect(s3.text).toBe("final")
  })

  it("does not consume bytes that look like a partial marker but aren't", () => {
    const p = createThinkTagParser()
    const r1 = p.feed("price < 100, weight > 50")
    const s1 = summarize(r1.events)
    expect(s1.text).toBe("price < 100, weight > 50")
    expect(s1.transitions).toEqual([])
  })

  it("treats a lone `<` followed by non-tag text as plain text", () => {
    const p = createThinkTagParser()
    p.feed("<") // '<' held in pending buffer, no events yet
    const r2 = p.feed("br>line")
    const s2 = summarize(r2.events)
    expect(s2.text).toBe("<br>line")
    expect(s2.transitions).toEqual([])
  })

  it("handles multiple consecutive <think>...</think> blocks ordered correctly", () => {
    const p = createThinkTagParser()
    const r = p.feed("<think>first</think>middle<think>second</think>last")
    const types = r.events.map((e) => e.type)
    // Strict ordering: start, delta('first'), end, text('middle'),
    // start, delta('second'), end, text('last')
    expect(types).toEqual([
      "reasoning-start",
      "reasoning-delta",
      "reasoning-end",
      "text",
      "reasoning-start",
      "reasoning-delta",
      "reasoning-end",
      "text",
    ])
    const s = summarize(r.events)
    expect(s.reasoning).toBe("firstsecond")
    expect(s.text).toBe("middlelast")
  })

  it("flush() emits a final 'reasoning-end' if stream ends mid-thinking", () => {
    const p = createThinkTagParser()
    p.feed("<think>incomplete")
    const r = p.flush()
    const s = summarize(r.events)
    expect(s.transitions).toEqual(["reasoning-end"])
  })

  it("flush() emits no transitions when state is OUTSIDE", () => {
    const p = createThinkTagParser()
    p.feed("<think>complete</think>done")
    const r = p.flush()
    expect(r.events).toEqual([])
  })

  it("flush() flushes any pending-marker bytes as plain text when OUTSIDE", () => {
    const p = createThinkTagParser()
    p.feed("text<")
    const r = p.flush()
    const s = summarize(r.events)
    expect(s.text).toBe("<")
    expect(s.transitions).toEqual([])
  })

  it("flush() flushes pending bytes as reasoning + emits end when stuck mid-marker INSIDE", () => {
    const p = createThinkTagParser()
    p.feed("<think>x</thi") // INSIDE with pending '</thi'
    const r = p.flush()
    const s = summarize(r.events)
    expect(s.reasoning).toBe("</thi")
    expect(s.transitions).toEqual(["reasoning-end"])
  })
})
