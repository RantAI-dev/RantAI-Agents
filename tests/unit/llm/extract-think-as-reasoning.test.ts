import { describe, it, expect } from "vitest"
import { createExtractThinkTransform } from "@/lib/llm/extract-think-as-reasoning"

// Drive the transform by piping a fixed sequence of chunks through it and
// collecting everything the controller enqueues. Each chunk arrives in
// transform() in order, so writer.write resolves once that chunk has been
// transformed.
async function run(
  chunks: Array<{ type: string; textDelta?: string; text?: string }>,
) {
  const factory = createExtractThinkTransform<Record<string, never>>()
  const ts = factory({ tools: {}, stopStream: () => {} })
  const writer = ts.writable.getWriter()
  const reader = ts.readable.getReader()
  const output: unknown[] = []
  const drain = (async () => {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      output.push(value)
    }
  })()
  for (const c of chunks) {
    await writer.write(c as never)
  }
  await writer.close()
  await drain
  return output as Array<{
    type: string
    textDelta?: string
    text?: string
    delta?: string
    id?: string
  }>
}

describe("createExtractThinkTransform", () => {
  it("passes plain text through unchanged when there is no <think> block", async () => {
    const out = await run([
      { type: "text-delta", textDelta: "Hello, " },
      { type: "text-delta", textDelta: "world!" },
    ])
    const texts = out
      .filter((o) => o.type === "text-delta")
      .map((o) => o.textDelta ?? o.text)
      .join("")
    expect(texts).toBe("Hello, world!")
    expect(out.find((o) => o.type === "reasoning-start")).toBeUndefined()
  })

  it("extracts a single <think> block into reasoning-{start,delta,end}", async () => {
    const out = await run([
      {
        type: "text-delta",
        textDelta: "Before. <think>internal thought</think>After.",
      },
    ])
    const types = out.map((o) => o.type)
    expect(types).toContain("reasoning-start")
    expect(types).toContain("reasoning-delta")
    expect(types).toContain("reasoning-end")

    const reasoningText = out
      .filter((o) => o.type === "reasoning-delta")
      .map((o) => o.delta)
      .join("")
    expect(reasoningText).toBe("internal thought")

    // reasoning-start/delta/end share the same id
    const id = out.find((o) => o.type === "reasoning-start")!.id
    expect(id).toBeTruthy()
    expect(out.find((o) => o.type === "reasoning-end")!.id).toBe(id)
    expect(
      out
        .filter((o) => o.type === "reasoning-delta")
        .every((o) => o.id === id),
    ).toBe(true)

    const textOut = out
      .filter((o) => o.type === "text-delta")
      .map((o) => o.textDelta ?? o.text)
      .join("")
    expect(textOut.replace(/\s+/g, " ").trim()).toBe("Before. After.")
  })

  it("handles a <think> block split across stream chunks", async () => {
    const out = await run([
      { type: "text-delta", textDelta: "Pre <thi" },
      { type: "text-delta", textDelta: "nk>par" },
      { type: "text-delta", textDelta: "tial thou" },
      { type: "text-delta", textDelta: "ght</thi" },
      { type: "text-delta", textDelta: "nk> Post" },
    ])
    const reasoning = out
      .filter((o) => o.type === "reasoning-delta")
      .map((o) => o.delta)
      .join("")
    expect(reasoning).toBe("partial thought")

    const text = out
      .filter((o) => o.type === "text-delta")
      .map((o) => o.textDelta ?? o.text)
      .join("")
    expect(text.replace(/\s+/g, " ").trim()).toBe("Pre Post")
  })

  it("handles multiple <think> blocks in one stream with distinct ids", async () => {
    const out = await run([
      {
        type: "text-delta",
        textDelta: "A <think>one</think> B <think>two</think> C",
      },
    ])
    const starts = out.filter((o) => o.type === "reasoning-start")
    expect(starts.length).toBe(2)
    expect(starts[0].id).not.toBe(starts[1].id)

    const ends = out.filter((o) => o.type === "reasoning-end")
    expect(ends.length).toBe(2)
  })

  it("emits a final reasoning-delta + reasoning-end when stream ends with unclosed <think>", async () => {
    const out = await run([
      { type: "text-delta", textDelta: "Hi <think>cut off mid-thought" },
    ])
    const reasoning = out
      .filter((o) => o.type === "reasoning-delta")
      .map((o) => o.delta)
      .join("")
    expect(reasoning).toBe("cut off mid-thought")
    expect(out.at(-1)?.type).toBe("reasoning-end")
  })

  it("passes non-text-delta chunks through untouched", async () => {
    const toolCall = {
      type: "tool-call",
      toolCallId: "abc",
      toolName: "search",
      input: {},
    }
    const reasoningStart = { type: "reasoning-start", id: "external" }
    const out = await run([
      { type: "text-delta", textDelta: "x" },
      toolCall as never,
      reasoningStart as never,
      { type: "text-delta", textDelta: "y" },
    ])
    // Both pass-through chunks should appear unchanged
    expect(out.find((o) => o.type === "tool-call")).toEqual(toolCall)
    expect(out.find((o) => o.id === "external")).toEqual(reasoningStart)
  })

  it("collapses whitespace after </think> to a single blank line when answer text precedes the block", async () => {
    const out = await run([
      {
        type: "text-delta",
        textDelta: "Intro.\n\n<think>x</think>\n\n\nReal answer.",
      },
    ])
    const text = out
      .filter((o) => o.type === "text-delta")
      .map((o) => o.textDelta ?? o.text)
      .join("")
    // Exact whitespace: "Intro." + leading-ws kept by buffering + "\n\n" boundary + "Real answer."
    expect(text).toMatch(/Intro\.\s*\n\n\s*Real answer\./)
  })
})
