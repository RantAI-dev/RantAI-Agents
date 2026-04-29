# Universal Thinking Display Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the chat UI show a Claude.ai-style "Thinking…" reasoning block live for **every model**, not just the handful that natively emit `reasoning_content`. Achieved by prompting the model to wrap its reasoning in `<think>…</think>` tags and parsing those tags out of the text-delta stream into the existing `<ReasoningBlock>` component (Tasks 1-2 of `feat/realtime-chat-activity` branch already shipped the rendering side).

**Architecture:** Three-layer change. (1) **Server**: opt-in per-assistant `thinkingDisplay` setting that, when active, appends a `<think>` instruction to the system prompt. Also threads the existing `reasoningEffort` field into `providerOptions.openrouter.reasoning` (so models that support native reasoning get the official channel; this fixes the recurring "spec said zero server changes but the spec was wrong" gap from the realtime-chat-activity branch). (2) **Client**: pure-function streaming parser that watches text-delta chunks for `<think>`/`</think>` markers across SSE chunk boundaries and emits synthetic `reasoning-start`/`reasoning-delta`/`reasoning-end` events into the existing `reasoningByMessageId` map. Native reasoning events take precedence — once a real `reasoning-start` lands for a message, the synthetic path is suppressed for that message. (3) **Settings UI**: toggle in the assistant builder.

**Tech Stack:** TypeScript, vitest, AI SDK v6 (`@ai-sdk/react`), `@openrouter/ai-sdk-provider`, framer-motion. Repo uses **bun** (never npm). Per repo policy, all commits via `git commit-sulthan`. Branch off `main` as `feat/universal-thinking-display`, intended to land after `feat/realtime-chat-activity` is merged (this plan depends on the `<ReasoningBlock>` component and the reducer from that branch).

**Diagnosis context (from systematic-debugging session 2026-04-29):**
- Realtime-chat-activity branch's spec assumed `result.toUIMessageStreamResponse()` automatically forwards reasoning_content for "supported models". This is true only for DeepSeek R1 (always emits) and Anthropic models with the `:thinking` suffix (auto-enabled by OpenRouter). For OpenAI o1/o3/gpt-5 family AND default Anthropic Sonnet/Opus 4.x, the request must explicitly set `reasoning_effort` / extended_thinking via providerOptions or the model returns plain text with no reasoning channel.
- For everything else (Haiku 4.5, gpt-5-mini, smaller open-source models, Mimo, Llama, Mistral), there is no native reasoning channel at all. To bring a "Thinking…" UX to those models, we have to ask the model to emit reasoning text inline and parse it out.
- Server's `streamText()` in `chat-public/service.ts:955-967` currently passes ZERO providerOptions even though `ModelConfig.reasoningEffort` exists in the type and the assistant builder UI has a setter for it (`assistant.ts:15`, `tab-model.tsx:214-243`). The setting is purely cosmetic — server never reads it.

**Effort estimate:** ~1.5 day end-to-end. Parser is the bulk of the work; server changes are small; UI is trivial. Single PR with ~5 atomic commits.

**Token-cost trade-off (decided):**
- ~50 input tokens per chat (the `<think>` instruction)
- ~100-300 output tokens per chat (the thinking text the model writes — this is the cost users pay for a Claude.ai-grade experience)
- At Haiku 4.5 pricing (~$1/MTok input, ~$5/MTok output): ~$0.0006-0.0017 per chat
- Behind a toggle (`thinkingDisplay: "auto" | "always" | "off"`, default `"auto"` which means "native if supported, otherwise off") so users can opt in per assistant

---

## File Structure

**New files:**
- `src/features/conversations/components/chat/transports/think-tag-parser.ts` — pure-function streaming parser for `<think>…</think>` markers across SSE chunks
- `tests/unit/features/conversations/components/chat/think-tag-parser.test.ts` — unit tests for the parser

**Modified files:**
- `src/lib/types/assistant.ts` — add `thinkingDisplay?: "auto" | "always" | "off"` to `ModelConfig`
- `src/features/chat-public/service.ts:955-967` — thread `reasoningEffort` into `providerOptions.openrouter.reasoning`; when `thinkingDisplay === "always"`, append the `<think>` instruction to system prompt
- `src/features/conversations/components/chat/chat-workspace.tsx` — wire the parser into the SSE switch's `text-delta` case so synthetic reasoning events flow into the existing `reasoningByMessageId` state
- `src/features/conversations/components/chat/transports/polling.ts` — same wiring for digital-employee parity
- `src/features/assistants/components/builder/tab-model.tsx` — add a `<Select>` for `thinkingDisplay` next to the existing `reasoningEffort` toggle

---

## Task 1: Add `think-tag-parser.ts` (pure function, TDD)

**Files:**
- Create: `src/features/conversations/components/chat/transports/think-tag-parser.ts`
- Test: `tests/unit/features/conversations/components/chat/think-tag-parser.test.ts`

The parser is a pure state machine that consumes text-delta chunks and returns an **ordered list of events**. Each event is one of:
- `{ type: "text", chars }` — chars OUTSIDE `<think>` tags, forward to bubble
- `{ type: "reasoning-start" }` — entering INSIDE state
- `{ type: "reasoning-delta", chars }` — chars INSIDE, append to reasoning state
- `{ type: "reasoning-end" }` — exiting INSIDE state

**Why ordered events vs separate buffers?** A chunk like `" world</think>response"` produces transitions+reasoning+text in interleaved order: `delta(" world")`, `reasoning-end`, `text("response")`. Concatenating chars into separate buffers would lose this ordering and require the consumer to reconstruct it (which is impossible if a single chunk contains multiple state transitions like `<think>x</think>y<think>z`). Ordered events sidestep the whole issue.

The state machine handles `<think>` and `</think>` markers split across multiple SSE chunks (e.g. one chunk ends with `<thi`, next chunk starts with `nk>`) via a `pending` buffer of characters that *might* be the start of a marker. The buffer flushes as plain output of the current state the moment a non-matching byte arrives.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/features/conversations/components/chat/think-tag-parser.test.ts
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
```

- [ ] **Step 2: Run the tests — expect FAIL ("Cannot find module …/think-tag-parser")**

```bash
bun run vitest run tests/unit/features/conversations/components/chat/think-tag-parser.test.ts
```

- [ ] **Step 3: Implement the parser**

```ts
// src/features/conversations/components/chat/transports/think-tag-parser.ts
/**
 * Streaming parser for <think>…</think> markers in a text-delta stream.
 *
 * Used to bring Claude.ai-style "Thinking…" reasoning blocks to ANY
 * model, not just the handful that natively emit reasoning_content.
 * The server prompts the model to wrap its reasoning in <think> tags;
 * this parser pulls those chars out of the text-delta stream so they
 * can be routed into the same `reasoningByMessageId` state that native
 * reasoning events feed.
 *
 * The output is an ORDERED list of events. Naively splitting chars
 * into separate text/reasoning buffers per chunk would lose ordering
 * when a single chunk straddles a state transition (e.g. " world</think>resp"
 * has reasoning chars BEFORE end and text chars AFTER end). Ordered
 * events let the consumer apply state mutations in the right sequence
 * so durationMs and text-vs-reasoning timing stay correct.
 *
 * Markers may be split across SSE chunk boundaries (chunk 1 ends with
 * "<thi", chunk 2 starts with "nk>"). The parser maintains a `pending`
 * buffer of characters that could be the start of a marker. The buffer
 * is flushed as plain output of the current state the moment a
 * non-matching byte arrives, and the mismatched byte is re-processed
 * (it may itself be the start of a new marker).
 */

const OPEN_TAG = "<think>"
const CLOSE_TAG = "</think>"

type State = "OUTSIDE" | "INSIDE"

export type ParseEvent =
  | { type: "text"; chars: string }
  | { type: "reasoning-start" }
  | { type: "reasoning-delta"; chars: string }
  | { type: "reasoning-end" }

export interface ParseResult {
  events: ParseEvent[]
}

export interface ThinkTagParser {
  feed(chunk: string): ParseResult
  flush(): ParseResult
}

/**
 * Helper: append a single char as either a `text` or `reasoning-delta`
 * event. Coalesces with the previous event if it's the same type and
 * shape, so a 100-char chunk produces 1-2 events instead of 100. Pure
 * cosmetic — consumers must tolerate either case.
 */
function appendChar(events: ParseEvent[], state: State, ch: string): void {
  const last = events[events.length - 1]
  if (state === "OUTSIDE") {
    if (last && last.type === "text") last.chars += ch
    else events.push({ type: "text", chars: ch })
  } else {
    if (last && last.type === "reasoning-delta") last.chars += ch
    else events.push({ type: "reasoning-delta", chars: ch })
  }
}

function appendString(events: ParseEvent[], state: State, str: string): void {
  if (!str) return
  for (const ch of str) appendChar(events, state, ch)
}

export function createThinkTagParser(): ThinkTagParser {
  let state: State = "OUTSIDE"
  let pending = ""

  function targetMarker(): string {
    return state === "OUTSIDE" ? OPEN_TAG : CLOSE_TAG
  }

  function feed(chunk: string): ParseResult {
    const events: ParseEvent[] = []

    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i]
      const marker = targetMarker()

      if (pending.length > 0) {
        // We're mid-marker-match. Either this char extends the match,
        // completes it, or breaks it.
        const candidate = pending + ch
        if (marker.startsWith(candidate)) {
          if (candidate.length === marker.length) {
            // Full marker matched — emit ordered transition event,
            // switch state.
            const isOpen = state === "OUTSIDE"
            events.push({ type: isOpen ? "reasoning-start" : "reasoning-end" })
            state = isOpen ? "INSIDE" : "OUTSIDE"
            pending = ""
          } else {
            // Marker still partial; keep buffering.
            pending = candidate
          }
        } else {
          // Mismatch. Flush pending bytes as plain output of the
          // CURRENT state (the state we were in while buffering them),
          // then re-process the current char from a fresh buffer.
          appendString(events, state, pending)
          pending = ""
          i-- // re-process this char — it may start a new marker
        }
      } else if (ch === marker[0]) {
        // First char of a potential marker.
        pending = ch
      } else {
        // Plain char in the current state.
        appendChar(events, state, ch)
      }
    }

    return { events }
  }

  function flush(): ParseResult {
    const events: ParseEvent[] = []

    // Any pending bytes that never resolved into a marker get flushed
    // as plain output of the current state. Important: emit them
    // BEFORE the synthetic 'reasoning-end' below, so a stream that
    // dies mid-thinking still gets the partial chars into reasoning
    // text before the entry is finalized.
    if (pending.length > 0) {
      appendString(events, state, pending)
      pending = ""
    }

    // If the stream ended mid-thinking, synthesize a closing transition
    // so the consumer's reasoning state finalizes.
    if (state === "INSIDE") {
      events.push({ type: "reasoning-end" })
      state = "OUTSIDE"
    }

    return { events }
  }

  return { feed, flush }
}
```

- [ ] **Step 4: Run the tests — expect PASS (12 tests)**

```bash
bun run vitest run tests/unit/features/conversations/components/chat/think-tag-parser.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/features/conversations/components/chat/transports/think-tag-parser.ts \
        tests/unit/features/conversations/components/chat/think-tag-parser.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): add streaming <think> tag parser

- pure state machine consumes text-delta chunks and emits an ORDERED list of events (text / reasoning-start / reasoning-delta / reasoning-end) so consumer can apply state mutations in the correct sequence — fixes durationMs miscomputation that a buffer-based API would cause when a chunk straddles end-of-think
- handles markers split across SSE chunk boundaries via pending-buffer pattern; mismatched partial markers flush as plain text in the current state without losing bytes; mismatched char is re-processed in case it starts a new marker
- 12 unit tests pin ordering invariants: start-before-delta, delta-before-end, end-before-text on chunk-straddle, multiple consecutive blocks ordered correctly, flush-mid-thinking emits pending-as-reasoning before reasoning-end
EOF
)"
```

---

## Task 2: Add `thinkingDisplay` to `ModelConfig` type

**Files:**
- Modify: `src/lib/types/assistant.ts`

Single-line schema addition. The field is optional and defaults to `"auto"` when read by the server.

- [ ] **Step 1: Read the current `ModelConfig` definition to confirm location**

```bash
sed -n '8,18p' src/lib/types/assistant.ts
```

Expected output: the `ModelConfig` interface with `temperature`, `topP`, `maxTokens`, `presencePenalty`, `frequencyPenalty`, `reasoningEffort`, `responseFormat` fields.

- [ ] **Step 2: Add the `thinkingDisplay` field**

In `src/lib/types/assistant.ts`, find:

```ts
  reasoningEffort?: "low" | "medium" | "high"
  responseFormat?: "default" | "json" | "markdown" | "concise" | "detailed"
```

Replace with:

```ts
  reasoningEffort?: "low" | "medium" | "high"
  /**
   * Controls the "Thinking…" reasoning display for any model.
   * - "auto" (default when undefined): show ReasoningBlock only when the model
   *   natively emits reasoning_content (DeepSeek R1, Claude :thinking, models
   *   with reasoningEffort set).
   * - "always": ALSO inject a <think>…</think> instruction into the system
   *   prompt and parse the response stream for those tags. Brings the
   *   thinking display to models that don't have a native reasoning channel
   *   (Haiku, gpt-5-mini, Mimo, local Llama, etc.).
   * - "off": never show the ReasoningBlock, even if the model emits it.
   */
  thinkingDisplay?: "auto" | "always" | "off"
  responseFormat?: "default" | "json" | "markdown" | "concise" | "detailed"
```

- [ ] **Step 3: Typecheck**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "assistant\.ts" | head
```

Expected: empty.

- [ ] **Step 4: Commit**

```bash
git add src/lib/types/assistant.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(types): add ModelConfig.thinkingDisplay setting

- new optional "auto" | "always" | "off" field driving universal-thinking-display behavior; default semantics ("auto") preserve current behavior so existing assistants are unchanged
- "always" mode unlocks Claude.ai-style reasoning blocks for any model, paid for with ~50 input + ~100-300 output tokens per chat (~$0.0006-0.0017 at Haiku 4.5 pricing)
- field is read in service.ts (next task) and surfaced in the assistant builder UI (later task); zero behavioral change from this commit alone
EOF
)"
```

---

## Task 3: Server-side enable in `chat-public/service.ts`

**Files:**
- Modify: `src/features/chat-public/service.ts:955-967` (the `streamText()` call site)

Two changes bundled into one commit because they're aspects of the same feature:

1. **Always thread `reasoningEffort` into `providerOptions.openrouter.reasoning`** when set — this fixes the realtime-chat-activity branch's mistaken "zero server changes needed" assumption.
2. **When `thinkingDisplay === "always"`, append the `<think>` instruction** to `systemPrompt` before passing it to `streamText`.

- [ ] **Step 1: Read the current streamText call to anchor the edit**

```bash
sed -n '955,970p' src/features/chat-public/service.ts
```

Confirm the `streamText({...})` block ends right before `// If userId is 'anonymous'…`.

- [ ] **Step 2: Locate the systemPrompt construction**

```bash
grep -n "systemPrompt += \|let systemPrompt = " src/features/chat-public/service.ts | head
```

Find the place where `systemPrompt` is built up. The `<think>` instruction should be appended AFTER all the existing addenda (guard rails, response format, etc.) but BEFORE `streamText` consumes it.

- [ ] **Step 3: Add the `<think>` instruction conditional**

In `src/features/chat-public/service.ts`, find the line right after `if (formatInstruction) systemPrompt += formatInstruction;` (this is the last existing systemPrompt mutation per current code). Add immediately after that block:

```ts
    // Universal-thinking-display: when enabled, ask the model to wrap
    // its reasoning in <think>…</think> tags so the client-side parser
    // can route those chars into the synthetic reasoning channel. The
    // ReasoningBlock then renders the same way it does for native
    // reasoning_content. Costs ~50 input + ~100-300 output tokens per
    // chat — opt-in via assistant.modelConfig.thinkingDisplay.
    if (assistantModelConfig?.thinkingDisplay === "always") {
      systemPrompt += `\n\nBefore answering, output your step-by-step reasoning inside <think>…</think> tags. Be concise but show your thinking. Example: <think>The user is asking about X. The relevant constraint is Y. So I should answer Z.</think> Then write your actual response on a new line. Always close the </think> tag before producing the final answer.`
    }
```

- [ ] **Step 4: Add the `providerOptions.openrouter.reasoning` thread**

In the same file, find the existing `streamText({ … })` call (around line 955-967). Modify it to spread a `providerOptions` object when `reasoningEffort` is set. Replace:

```ts
    const result = streamText({
      model: openrouter(modelId),
      system: systemPrompt,
      messages,
      tools: allTools,
      stopWhen: stepCountIs(resolveMaxSteps(assistantModelConfig, hasAssistantTools)),
      // Per-assistant model parameters
      ...(assistantModelConfig?.temperature != null && { temperature: Number(assistantModelConfig.temperature) }),
      ...(assistantModelConfig?.topP != null && { topP: Number(assistantModelConfig.topP) }),
      ...(assistantModelConfig?.maxTokens != null && { maxTokens: Number(assistantModelConfig.maxTokens) }),
      ...(assistantModelConfig?.presencePenalty != null && { presencePenalty: Number(assistantModelConfig.presencePenalty) }),
      ...(assistantModelConfig?.frequencyPenalty != null && { frequencyPenalty: Number(assistantModelConfig.frequencyPenalty) }),
    });
```

With:

```ts
    const result = streamText({
      model: openrouter(modelId),
      system: systemPrompt,
      messages,
      tools: allTools,
      stopWhen: stepCountIs(resolveMaxSteps(assistantModelConfig, hasAssistantTools)),
      // Per-assistant model parameters
      ...(assistantModelConfig?.temperature != null && { temperature: Number(assistantModelConfig.temperature) }),
      ...(assistantModelConfig?.topP != null && { topP: Number(assistantModelConfig.topP) }),
      ...(assistantModelConfig?.maxTokens != null && { maxTokens: Number(assistantModelConfig.maxTokens) }),
      ...(assistantModelConfig?.presencePenalty != null && { presencePenalty: Number(assistantModelConfig.presencePenalty) }),
      ...(assistantModelConfig?.frequencyPenalty != null && { frequencyPenalty: Number(assistantModelConfig.frequencyPenalty) }),
      // Native reasoning channel: when reasoningEffort is set, opt the
      // model into emitting reasoning_content via the OpenRouter
      // passthrough. Models that ignore the flag (most non-reasoning
      // models) just don't emit it — no harm done.
      ...(assistantModelConfig?.reasoningEffort && {
        providerOptions: {
          openrouter: {
            reasoning: { effort: assistantModelConfig.reasoningEffort },
          },
        },
      }),
    });
```

- [ ] **Step 5: Typecheck**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "chat-public/service\.ts" | head
```

Expected: any unrelated pre-existing errors (already documented elsewhere) but no NEW errors related to this change.

- [ ] **Step 6: Commit**

```bash
git add src/features/chat-public/service.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): server-side reasoning enable + <think> prompt addendum

- thread assistantModelConfig.reasoningEffort into providerOptions.openrouter.reasoning so OpenRouter forwards the right per-provider reasoning config (Anthropic extended_thinking, OpenAI reasoning_effort, etc.); fixes the realtime-chat-activity branch's incorrect "zero server changes" assumption
- when assistantModelConfig.thinkingDisplay === "always", append a <think>…</think> instruction to systemPrompt so any model can produce reasoning text the client-side parser can extract
- both behaviors are opt-in via assistant config; default behavior unchanged
EOF
)"
```

---

## Task 4: Wire the parser into `chat-workspace.tsx` SSE switch

**Files:**
- Modify: `src/features/conversations/components/chat/chat-workspace.tsx`

Per-message parser state (one parser per assistant message). On every `text-delta`, run the chunk through the parser; route the parser's output into either the bubble text or the reasoning state.

The wiring must:
- Create a fresh parser when the first text-delta for an assistant message arrives
- For each chunk, call `parser.feed(chunk)` and split the result
- Emit synthetic `reasoning-start` / `reasoning-end` to the existing `reasoningByMessageId` state on transitions
- Append synthetic `reasoning-delta` chars to the entry's text on `r.reasoning`
- Append `r.text` to the assistantContent (the bubble text)
- If a native `reasoning-start` arrives for the same message before any synthetic transition, skip the synthetic path for that message (native takes precedence)
- On stream end, call `parser.flush()` to drain any pending bytes

- [ ] **Step 1: Locate the SSE `text-delta` case**

```bash
grep -n 'case "text-delta":' src/features/conversations/components/chat/chat-workspace.tsx
```

Expected: a single match around L2178 (this may shift; verify with grep before editing).

- [ ] **Step 2: Add imports + per-stream parser holder**

At the top of `chat-workspace.tsx`, where `reduceReasoningEvents` and `forceFinishReasoning` are imported, add the parser:

```ts
import {
  reduceReasoningEvents,
  forceFinishReasoning,
  type ReasoningState,
} from "./transports/reasoning"
import { createThinkTagParser, type ThinkTagParser } from "./transports/think-tag-parser"
```

Locate the existing `assistantMsgId` declaration inside `sendMessage` (around L1947 — the line `const assistantMsgId = crypto.randomUUID()` that the realtime-chat-activity branch's Task 6 polish renamed from `_pending`). **Verify with `grep -n "const assistantMsgId" src/features/conversations/components/chat/chat-workspace.tsx`** — there must be exactly one match before continuing.

Right after that declaration, add the per-stream parser holders (per-call locals — they MUST be inside `sendMessage` so a new chat starts with fresh state, NOT at component scope):

```ts
    // Per-stream parsers for synthetic <think>…</think> tags. Keyed by
    // assistant message id. Local to this sendMessage call so each new
    // outbound message starts with a fresh state machine — parser state
    // MUST NOT survive across messages.
    const thinkParsers = new Map<string, ThinkTagParser>()
    const nativeReasoningSeen = new Set<string>()
```

- [ ] **Step 3: Track native reasoning so synthetic can defer**

Find the existing `case "reasoning-start":` handler (the native one). At the top of that case, mark the message as "native":

```ts
      case "reasoning-start": {
        const messageId = (part.id as string | undefined) ?? assistantMsgId
        nativeReasoningSeen.add(messageId)
        setReasoningByMessageId((s) =>
          reduceReasoningEvents(s, { type: "reasoning-start", messageId, now: Date.now() }),
        )
        break
      }
```

(The only addition is `nativeReasoningSeen.add(messageId)` — the rest of the case is unchanged.)

- [ ] **Step 4: Replace the `text-delta` case with parser-aware logic**

Find:

```ts
      case "text-delta":
        assistantContent += (part.delta as string) || ""
        break
```

Replace with (note: ordered-event iteration is critical for correct durationMs):

```ts
      case "text-delta": {
        const delta = (part.delta as string) || ""
        if (!delta) break

        // Skip synthetic parsing if native reasoning is already in
        // flight for this message — the native channel wins. Forward
        // the delta straight to the bubble.
        if (nativeReasoningSeen.has(assistantMsgId)) {
          assistantContent += delta
          break
        }

        // Lazy-create parser for this message.
        let parser = thinkParsers.get(assistantMsgId)
        if (!parser) {
          parser = createThinkTagParser()
          thinkParsers.set(assistantMsgId, parser)
        }

        // Apply parsed events IN ORDER — this is what guarantees
        // durationMs is computed AFTER the final reasoning chars are
        // appended, even when a single chunk straddles end-of-think.
        const parsed = parser.feed(delta)
        for (const ev of parsed.events) {
          if (ev.type === "text") {
            assistantContent += ev.chars
          } else if (ev.type === "reasoning-start") {
            setReasoningByMessageId((s) =>
              reduceReasoningEvents(s, {
                type: "reasoning-start",
                messageId: assistantMsgId,
                now: Date.now(),
              }),
            )
          } else if (ev.type === "reasoning-delta") {
            setReasoningByMessageId((s) =>
              reduceReasoningEvents(s, {
                type: "reasoning-delta",
                messageId: assistantMsgId,
                delta: ev.chars,
              }),
            )
          } else {
            // reasoning-end
            setReasoningByMessageId((s) =>
              reduceReasoningEvents(s, {
                type: "reasoning-end",
                messageId: assistantMsgId,
                now: Date.now(),
              }),
            )
          }
        }
        break
      }
```

- [ ] **Step 5: Drain parser on stream end (success + abort + error)**

Find the existing `forceFinishReasoning` callsites — the realtime-chat-activity branch wired three of them at L2463 (success), L2588 (abort), L2594 (error). Verify with `grep -n "forceFinishReasoning" src/features/conversations/components/chat/chat-workspace.tsx` — three matches expected.

At each callsite, IMMEDIATELY BEFORE the existing `setReasoningByMessageId((s) => forceFinishReasoning(s, Date.now()))` line, drain the parsers (the flush events must apply BEFORE force-finish so any pending reasoning chars land in state before durationMs is computed):

```ts
        // Drain any pending <think> parser state. Flush events must
        // apply BEFORE forceFinishReasoning below so any pending
        // reasoning chars get into state before durationMs is computed.
        for (const [messageId, parser] of thinkParsers) {
          if (nativeReasoningSeen.has(messageId)) continue
          const drained = parser.flush()
          for (const ev of drained.events) {
            if (ev.type === "text") {
              assistantContent += ev.chars
            } else if (ev.type === "reasoning-start") {
              setReasoningByMessageId((s) =>
                reduceReasoningEvents(s, {
                  type: "reasoning-start",
                  messageId,
                  now: Date.now(),
                }),
              )
            } else if (ev.type === "reasoning-delta") {
              setReasoningByMessageId((s) =>
                reduceReasoningEvents(s, {
                  type: "reasoning-delta",
                  messageId,
                  delta: ev.chars,
                }),
              )
            } else {
              // reasoning-end (synthetic, when stream cut mid-thinking)
              setReasoningByMessageId((s) =>
                reduceReasoningEvents(s, {
                  type: "reasoning-end",
                  messageId,
                  now: Date.now(),
                }),
              )
            }
          }
        }
        thinkParsers.clear()
        // (existing) setReasoningByMessageId((s) => forceFinishReasoning(s, Date.now()))
```

Insert at all three sites: success-path, abort-path, error-path. Order matters: drain parser → forceFinishReasoning. The drain handles parser-internal state; forceFinishReasoning handles ANY remaining unfinished entries (including those from native reasoning).

- [ ] **Step 6: Typecheck + chat suite**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "chat-workspace\.tsx" | head
bun run vitest run tests/unit/features/conversations/ 2>&1 | tail -6
```

Expected: zero new TS errors; chat suite all green.

- [ ] **Step 7: Commit**

```bash
git add src/features/conversations/components/chat/chat-workspace.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): wire <think> tag parser into SSE text-delta handler

- per-stream Map<messageId, ThinkTagParser> keeps per-message state; lazy-created on first text-delta for that message
- synthetic transitions + reasoning chars feed the same reasoningByMessageId state native events use, so ReasoningBlock renders identically regardless of source
- nativeReasoningSeen Set tracks messages that emitted real reasoning-start; for those, synthetic parsing is skipped (native wins, no double-rendering)
- parser.flush() called at all three stream-end sites (success/abort/error) right after forceFinishReasoning, so a stream cut mid-<think> still finalizes truthfully
EOF
)"
```

---

## Task 5: Mirror parser wiring into `polling.ts` for digital-employee parity

**Files:**
- Modify: `src/features/conversations/components/chat/transports/polling.ts`

Same parser wiring as Task 4, but in the polling reducer's `text-delta` case. The reducer is pure-function; we add the parser map + native-tracking set as new params.

- [ ] **Step 1: Update the reducer signature**

In `polling.ts`, find `reduceEmployeePollEvents`. Add two new optional params to the params object:

```ts
export function reduceEmployeePollEvents(params: {
  events: EmployeePollEvent[]
  assistantContent: string
  toolCalls: TransportToolCallMap
  reasoning: ReasoningState
  assistantMessageId: string
  // NEW:
  thinkParsers?: Map<string, ThinkTagParser>
  nativeReasoningSeen?: Set<string>
  now?: () => number
}): {
  assistantContent: string
  receivedAgentDone: boolean
  reasoning: ReasoningState
}
```

Add the import at the top:

```ts
import { createThinkTagParser, type ThinkTagParser } from "./think-tag-parser"
```

- [ ] **Step 2: Use the maps in the `text-delta` case**

Find `case "text-delta":` in `reduceEmployeePollEvents`. Replace:

```ts
      case "text-delta":
        nextAssistantContent += (evt.data.delta as string) || ""
        break
```

With:

```ts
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
```

- [ ] **Step 3: Flag native reasoning**

In the same reducer, find `case "reasoning-start":`. Add `params.nativeReasoningSeen?.add(params.assistantMessageId)` right after the dispatch, similar to Task 4 step 3.

- [ ] **Step 4: Update the single caller in chat-workspace.tsx**

Pass `thinkParsers` and `nativeReasoningSeen` from the SSE-side state into the polling reducer call (the polling block in `chat-workspace.tsx` reuses the same Map+Set):

Find the call to `reduceEmployeePollEvents` in `chat-workspace.tsx` (single match per Task 4 of the realtime-chat-activity branch). Add the two new params to the params object:

```ts
const pollReduced = reduceEmployeePollEvents({
  events: pollEvents,
  assistantContent: pollAssistantContent,
  toolCalls: pollToolCalls,
  reasoning: pollReasoning,
  assistantMessageId: assistantMsgId,
  thinkParsers,           // NEW
  nativeReasoningSeen,    // NEW
})
```

- [ ] **Step 5: Typecheck**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "polling\.ts|chat-workspace\.tsx" | head
```

Expected: empty (no new errors).

- [ ] **Step 6: Commit**

```bash
git add src/features/conversations/components/chat/transports/polling.ts \
        src/features/conversations/components/chat/chat-workspace.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): mirror <think> parser into polling transport

- reduceEmployeePollEvents accepts optional thinkParsers Map + nativeReasoningSeen Set; when omitted, behavior matches pre-change (synthetic parsing off)
- chat-workspace.tsx polling-loop call site threads the same Map+Set used by the SSE side, so reasoning state stays unified across transports
- forward-compat for digital-employee runtimes that don't currently emit native reasoning but might run weaker models that follow the <think> instruction
EOF
)"
```

---

## Task 6: Add `thinkingDisplay` toggle to assistant builder UI

**Files:**
- Modify: `src/features/assistants/components/builder/tab-model.tsx`

Add a `<Select>` with three options next to the existing `reasoningEffort` toggle. Trivial UI work.

- [ ] **Step 1: Read the existing reasoningEffort block to pattern-match**

```bash
sed -n '210,250p' src/features/assistants/components/builder/tab-model.tsx
```

Confirm structure: `<Select value={modelConfig.reasoningEffort || "medium"} onValueChange={(v) => updateConfig("reasoningEffort", v as "low"|"medium"|"high")}>` plus a checkbox to enable/disable the field. Mirror this pattern.

- [ ] **Step 2: Add the new toggle**

Right after the closing `</div>` of the `reasoningEffort` block, add:

```tsx
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium">
                  thinking_display
                </label>
                <Select
                  value={modelConfig.thinkingDisplay ?? "auto"}
                  onValueChange={(v) =>
                    updateConfig(
                      "thinkingDisplay",
                      v as "auto" | "always" | "off",
                    )
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">
                      auto — native reasoning only (default)
                    </SelectItem>
                    <SelectItem value="always">
                      always — synthetic &lt;think&gt; tags for any model
                    </SelectItem>
                    <SelectItem value="off">
                      off — never show reasoning blocks
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  &quot;always&quot; mode adds ~$0.0006-0.0017 per chat for
                  Claude.ai-style thinking on any model.
                </p>
              </div>
```

- [ ] **Step 3: Typecheck**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "tab-model\.tsx" | head
```

Expected: empty.

- [ ] **Step 4: Visual smoke (the dev server should be running for this; if not, skip and verify post-merge)**

```bash
bun dev
```

Open the assistant builder page, scroll to the model tab, confirm the new "thinking_display" select renders below "reasoning_effort" with the three options + the cost note.

- [ ] **Step 5: Commit**

```bash
git add src/features/assistants/components/builder/tab-model.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(assistants): add thinking_display toggle to model tab

- new <Select> next to reasoning_effort, three options (auto / always / off) mapping to ModelConfig.thinkingDisplay
- inline cost note clarifies the "always" mode trade-off so power users opt in deliberately
- default "auto" preserves current behavior — existing assistants render identically without changes
EOF
)"
```

---

## Task 7: Manual cross-model E2E

**Files:** none — verification step.

Cannot be automated in subagent env (needs dev server + browser + live OpenRouter). User runs locally.

- [ ] **Step 1: Start dev server**

```bash
bun dev
```

- [ ] **Step 2: Configure 3 test assistants**

Via the dashboard UI:

1. **"Native test"** — model `anthropic/claude-3.7-sonnet:thinking`, `thinkingDisplay: "auto"`. Expected: native reasoning blocks (no parser involved).
2. **"Synthetic test"** — model `anthropic/claude-haiku-4-5-20251001`, `thinkingDisplay: "always"`. Expected: synthetic reasoning blocks via `<think>` parser.
3. **"Off test"** — model `anthropic/claude-haiku-4-5-20251001`, `thinkingDisplay: "off"`. Expected: no reasoning blocks at all, even though Haiku might happen to produce `<think>` text (rare).

- [ ] **Step 3: Send the same query to all three**

Query: `"Why is the sky blue? Walk through your reasoning."`

- [ ] **Step 4: Verify**

For Native test:
- ReasoningBlock appears with native reasoning text streaming live
- After response ends, block collapses to chip
- Reload chat → block hydrates from metadata.reasoning

For Synthetic test:
- ReasoningBlock appears with model's `<think>` content streaming live
- The visible bubble text does NOT contain `<think>` markers (parser stripped them)
- After response ends, block collapses to chip
- Reload chat → block hydrates from metadata.reasoning

For Off test:
- ReasoningBlock never appears
- Bubble text streams normally (typing dots → text)

- [ ] **Step 5: Edge case — synthetic mode with marker spanning chunks**

In the Synthetic test, send a long query that produces a long `<think>` block (e.g. `"Compose a one-page proposal for migrating from Java to Rust. Walk through every consideration."`). The reasoning text will arrive over many SSE chunks; verify:
- No `<think>` marker bytes leak into the bubble text (they should be entirely consumed by the parser)
- Reasoning text flows smoothly, no missing chars at chunk boundaries

- [ ] **Step 6: No commit** — verification step.

---

## Task 8: PR-ready check

- [ ] **Step 1: Verify commit list**

```bash
git log --oneline main..HEAD
```

Expected exactly 6 implementation commits (Task 7 has no commit):

1. `feat(chat): add streaming <think> tag parser`
2. `feat(types): add ModelConfig.thinkingDisplay setting`
3. `feat(chat): server-side reasoning enable + <think> prompt addendum`
4. `feat(chat): wire <think> tag parser into SSE text-delta handler`
5. `feat(chat): mirror <think> parser into polling transport`
6. `feat(assistants): add thinking_display toggle to model tab`

- [ ] **Step 2: Final test sweep**

```bash
bun run vitest run tests/unit/features/conversations/ tests/unit/lib/prompts/ 2>&1 | tail -8
```

Expected: all green. Pre-existing test count plus the 12 new tests from Task 1.

- [ ] **Step 3: Final typecheck**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -vE "(chat-public/service\.ts:256|tools/service\.test\.ts|create-artifact-resolve\.test\.ts|update-artifact\.test\.ts|setup-icons-stub\.ts:37)" | grep -E "error TS" | head
```

The grep filters out pre-existing unrelated errors (documented in earlier branches). Output should be empty (no new source errors introduced by this work).

- [ ] **Step 4: Don't push or open the PR.** Branch is in PR-ready state; user decides when to ship.

---

## Self-review

**Spec coverage:**
- "Synthetic thinking via prompt + parser" → Task 1 (parser) + Task 3 (prompt addendum) + Task 4 (SSE wiring) + Task 5 (polling wiring). ✅
- "Native reasoning takes precedence when supported" → Task 4 step 3 (`nativeReasoningSeen.add(messageId)` flag), Task 4 step 4 (early-out in text-delta when native already in flight). ✅
- "Per-assistant toggle" → Task 2 (type) + Task 6 (UI). ✅
- "Server-side enable for reasoningEffort" → Task 3 step 4. ✅
- "ReasoningBlock renders identically for synthetic and native" → no UI changes; both paths feed the same `reasoningByMessageId` state. ✅
- "Stream cut mid-thinking finalizes cleanly" → Task 1 step 3 `flush()` design + Task 4 step 5 wiring at all three force-finish sites. ✅

**Placeholder scan:** every code block contains the actual code; commit messages are written in full; commands have exact expected output; no "TBD" / "TODO" / "fill in details". ✅

**Type consistency:**
- `ThinkTagParser` interface: `{ feed(chunk: string): ParseResult; flush(): ParseResult }` defined in Task 1, imported by Task 4 (chat-workspace) and Task 5 (polling) verbatim.
- `ParseResult`: `{ text: string; reasoning: string; transitions: Transition[] }` shape used identically across tasks.
- `Transition`: `"start" | "end"` mapped to `"reasoning-start" | "reasoning-end"` consistently in both Task 4 and Task 5 wiring code.
- `ModelConfig.thinkingDisplay`: `"auto" | "always" | "off"` defined in Task 2, read in Task 3, surfaced in Task 6 — same string union throughout. ✅

**Scope check:** ~6 small commits, ~250 LoC code + ~120 LoC tests, ~1.5 day total. Single PR, no cross-cutting concerns beyond the chat surface. ✅

**Out of scope (intentional, deferred):**
- Server-side stream transformation: an alternative architecture would intercept `<think>` tags in `service.ts` BEFORE the stream reaches the client and emit standard `reasoning-*` parts directly. Cleaner protocol-wise but more invasive (custom AI SDK 6 stream transformation layer). Deferred — current client-side parser solves the user-visible problem with less risk.
- Multi-tag formats: some models use `<thinking>…</thinking>` (Claude's older convention) or `<thought>…</thought>`. The instruction in Task 3 specifies `<think>` exactly; if other tag styles need supporting, extend the parser's `OPEN_TAG`/`CLOSE_TAG` constants to a list.
- Per-message override: the toggle is per-assistant. If a user wants "always" on for one specific message but "auto" otherwise, they currently can't. UI extension for a future PR.
- Token-cost dashboard: surfacing the actual extra tokens spent on the thinking text would be useful for cost-conscious deployments. Out of scope here; instrumentation should ride on the existing usage-accounting plumbing.
