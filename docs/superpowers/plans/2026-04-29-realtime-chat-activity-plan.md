# Realtime Chat Activity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the dull "Thinking..." typing indicator with live, persisted reasoning blocks that surface model-emitted reasoning text (Claude 3.7+, DeepSeek-R1, o1) inline above the assistant response — collapsible after stream ends, hydrated from history on reload.

**Architecture:** Client-only change (no new server SSE events). AI SDK v6 already emits `reasoning-start`/`reasoning-delta`/`reasoning-end` parts via `result.toUIMessageStreamResponse()` for models that return reasoning content. We add a transport-side reducer-style handler (extends the existing pattern in `polling.ts`), persist reasoning into `DashboardMessage.metadata.reasoning` (no Prisma migration), and render via a new `<ReasoningBlock>` component mounted in the message bubble.

**Tech Stack:** React 19, AI SDK v6 (`ai@6.0.39`), framer-motion, vitest + @testing-library/react, Tailwind, Prisma. Repo uses **bun** (never npm). Per repo policy, all commits via `git commit-sulthan`.

**Spec:** [`docs/superpowers/specs/2026-04-29-realtime-chat-activity-design.md`](../specs/2026-04-29-realtime-chat-activity-design.md)

**Verifications resolved during plan-write (so the engineer doesn't re-verify):**
- AI SDK v6 emits `reasoning-start`/`reasoning-delta`/`reasoning-end` part types — confirmed in `node_modules/ai/dist/index.d.ts:1706-1715`
- `addDashboardChatSessionMessages` (service.ts:341) does **NOT** currently pass a `parts` field — only `id, role, content, replyTo, editHistory, sources, metadata`. So we round-trip reasoning via `metadata.reasoning` to avoid a Prisma migration.
- `DashboardMessage` Prisma model has `metadata Json?` (schema.prisma:414) — sufficient to store reasoning.
- `Brain` icon exists in `@/lib/icons` (icons.tsx:263).

---

## File Structure

**New files:**
- `src/features/conversations/components/chat/reasoning-block.tsx` — `<ReasoningBlock>` UI component (~180 LoC)
- `tests/unit/features/conversations/components/chat/reasoning-block.test.tsx` — component tests
- `tests/unit/features/conversations/components/chat/reduce-reasoning-events.test.ts` — reducer tests

**New helper (extracted reducer for testability):**
- `src/features/conversations/components/chat/transports/reasoning.ts` — `reduceReasoningEvents(state, event) → state` pure function shared between SSE (chat-workspace) and polling (polling.ts)

**Modified files:**
- `src/features/conversations/components/chat/chat-workspace.tsx` — add reasoning state, replace L2107-L2115 no-op handlers, mount `<ReasoningBlock>` in message bubble, force-finish in catch block
- `src/features/conversations/components/chat/transports/polling.ts` — add 3 reasoning cases via the shared reducer (digital-employee parity)
- `src/features/conversations/components/chat/chat-workspace.tsx` — adjust `isLoadingMessage` gate so TypingIndicator gives way to ReasoningBlock once reasoning starts
- `src/features/conversations/sessions/service.ts` — extend `addDashboardChatSessionMessages` to accept + persist `reasoning` inside `metadata`
- `src/hooks/use-chat-sessions.ts` (or wherever client posts messages) — pass through reasoning when saving assistant message

---

## Task 1: Add `reasoning.ts` reducer (pure function, easy to test)

**Files:**
- Create: `src/features/conversations/components/chat/transports/reasoning.ts`
- Test: `tests/unit/features/conversations/components/chat/reduce-reasoning-events.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/features/conversations/components/chat/reduce-reasoning-events.test.ts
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
```

- [ ] **Step 2: Run the tests — expect FAIL ("Cannot find module …/transports/reasoning")**

```bash
bun run vitest run tests/unit/features/conversations/components/chat/reduce-reasoning-events.test.ts
```

- [ ] **Step 3: Implement the reducer**

```ts
// src/features/conversations/components/chat/transports/reasoning.ts
/**
 * Pure reducer for AI SDK v6 reasoning stream events. Used by both the SSE
 * transport (chat-workspace.tsx) and the polling transport (polling.ts) so
 * the two transports stay in lockstep without each having to re-implement
 * the same state machine.
 */

export interface ReasoningEntry {
  text: string
  finished: boolean
  startedAt: number
  durationMs?: number
}

export type ReasoningState = Map<string, ReasoningEntry>

export type ReasoningEvent =
  | { type: "reasoning-start"; messageId: string; now: number }
  | { type: "reasoning-delta"; messageId: string; delta: string }
  | { type: "reasoning-end"; messageId: string; now: number }

export function reduceReasoningEvents(state: ReasoningState, event: ReasoningEvent): ReasoningState {
  const next = new Map(state)
  switch (event.type) {
    case "reasoning-start":
      next.set(event.messageId, { text: "", finished: false, startedAt: event.now })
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
```

- [ ] **Step 4: Run the tests — expect PASS (5 tests)**

```bash
bun run vitest run tests/unit/features/conversations/components/chat/reduce-reasoning-events.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/features/conversations/components/chat/transports/reasoning.ts \
        tests/unit/features/conversations/components/chat/reduce-reasoning-events.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): add reasoning event reducer

- pure function reduceReasoningEvents covers reasoning-start/delta/end with defensive ignore for stray deltas
- forceFinishReasoning closes in-flight entries on abort/network drop, untouched once already finished
- 5 unit tests pinning the contract; consumers (SSE + polling transports) wired in later tasks
EOF
)"
```

---

## Task 2: Add `<ReasoningBlock>` component (TDD)

**Files:**
- Create: `src/features/conversations/components/chat/reasoning-block.tsx`
- Test: `tests/unit/features/conversations/components/chat/reasoning-block.test.tsx`

- [ ] **Step 1: Write the failing tests**

```tsx
// tests/unit/features/conversations/components/chat/reasoning-block.test.tsx
// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { ReasoningBlock } from "@/features/conversations/components/chat/reasoning-block"

describe("ReasoningBlock", () => {
  it("renders nothing when text is empty and finished", () => {
    const { container } = render(<ReasoningBlock text="" finished={true} durationMs={0} />)
    expect(container.firstChild).toBeNull()
  })

  it("renders streaming state with spinner and live italic text auto-expanded", () => {
    render(<ReasoningBlock text="Considering options" finished={false} />)
    expect(screen.getByText(/considering options/i)).toBeVisible()
    expect(screen.getByRole("status", { name: /streaming/i })).toBeInTheDocument()
  })

  it("renders finished state collapsed by default with a summary chip", () => {
    render(<ReasoningBlock text="Done thinking" finished={true} durationMs={12340} />)
    // Summary chip visible
    expect(screen.getByRole("button", { name: /reasoned/i })).toBeVisible()
    expect(screen.getByText(/12s/)).toBeInTheDocument()
    // Body text not visible while collapsed
    expect(screen.queryByText("Done thinking")).not.toBeInTheDocument()
  })

  it("expands when the chip is clicked, collapses on second click", () => {
    render(<ReasoningBlock text="Full thoughts" finished={true} durationMs={5000} />)
    const chip = screen.getByRole("button", { name: /reasoned/i })

    fireEvent.click(chip)
    expect(screen.getByText("Full thoughts")).toBeVisible()

    fireEvent.click(chip)
    expect(screen.queryByText("Full thoughts")).not.toBeInTheDocument()
  })

  it("respects defaultExpanded=true on first render", () => {
    render(
      <ReasoningBlock text="Pre-expanded" finished={true} durationMs={3000} defaultExpanded={true} />
    )
    expect(screen.getByText("Pre-expanded")).toBeVisible()
  })

  it("rounds duration to seconds with one decimal under 10s and integer at/above 10s", () => {
    const { rerender } = render(<ReasoningBlock text="x" finished={true} durationMs={3450} />)
    expect(screen.getByText(/3\.5s/)).toBeInTheDocument()
    rerender(<ReasoningBlock text="x" finished={true} durationMs={12340} />)
    expect(screen.getByText(/12s/)).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run the tests — expect FAIL ("Cannot find module …/reasoning-block")**

```bash
bun run vitest run tests/unit/features/conversations/components/chat/reasoning-block.test.tsx
```

- [ ] **Step 3: Implement the component**

```tsx
// src/features/conversations/components/chat/reasoning-block.tsx
"use client"

import { memo, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { Brain, ChevronDown, Loader2 } from "@/lib/icons"
import { cn } from "@/lib/utils"

interface ReasoningBlockProps {
  text: string
  finished: boolean
  durationMs?: number
  defaultExpanded?: boolean
}

function formatDuration(ms: number): string {
  const seconds = ms / 1000
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`
}

export const ReasoningBlock = memo(function ReasoningBlock({
  text,
  finished,
  durationMs,
  defaultExpanded,
}: ReasoningBlockProps) {
  // While streaming, the block is always expanded so the user sees the
  // text accumulating. After finish we collapse to a chip unless the
  // caller asks otherwise (defaultExpanded — used by history hydration
  // when the user wants to start expanded).
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded ?? !finished)

  // After-finish empty reasoning — render nothing rather than show a
  // confusing "Reasoned · 0.0s · 0 chars" chip.
  if (finished && text.length === 0) return null

  const showBody = !finished || expanded

  return (
    <motion.div
      className="my-2"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <button
        type="button"
        onClick={() => {
          if (finished) setExpanded((v) => !v)
        }}
        className={cn(
          "flex items-center gap-2 text-xs w-full text-left transition-colors py-1",
          finished ? "cursor-pointer" : "cursor-default",
        )}
        aria-label={finished ? `Reasoned for ${formatDuration(durationMs ?? 0)}` : "Streaming reasoning"}
      >
        {finished ? (
          <Brain className="h-3.5 w-3.5 shrink-0 text-chart-2" />
        ) : (
          <Loader2
            role="status"
            aria-label="Streaming reasoning"
            className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground"
          />
        )}
        <span className="text-muted-foreground">
          {finished ? (
            <>
              <span className="font-medium text-foreground">Reasoned</span>
              {durationMs != null && <> · {formatDuration(durationMs)}</>}
              <> · {text.length} chars</>
            </>
          ) : (
            <>Reasoning…</>
          )}
        </span>
        {finished && (
          <ChevronDown
            className={cn(
              "h-3 w-3 shrink-0 text-muted-foreground transition-transform ml-auto",
              !expanded && "-rotate-90",
            )}
          />
        )}
      </button>

      <AnimatePresence initial={false}>
        {showBody && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="mt-1.5 ml-5 pl-3 border-l-2 border-border/50 text-xs text-muted-foreground italic whitespace-pre-wrap leading-relaxed">
              {text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
})
```

- [ ] **Step 4: Run the tests — expect PASS (6 tests)**

```bash
bun run vitest run tests/unit/features/conversations/components/chat/reasoning-block.test.tsx
```

- [ ] **Step 5: Commit**

```bash
git add src/features/conversations/components/chat/reasoning-block.tsx \
        tests/unit/features/conversations/components/chat/reasoning-block.test.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): add ReasoningBlock component

- streaming state shows spinner + live italic text auto-expanded
- finished state collapses to a Brain-icon chip "Reasoned · 12s · 247 chars" with click-to-toggle
- empty-after-finish renders null (no zero-content noise)
- duration formatter: 1 decimal under 10s, integer at/above
- 6 unit tests pin the public contract
EOF
)"
```

---

## Task 3: Wire reasoning handlers in `chat-workspace.tsx` SSE switch

**Files:**
- Modify: `src/features/conversations/components/chat/chat-workspace.tsx`

This task touches an in-tree 3700-LoC monolith — the changes are localized but live in a few specific spots. The line numbers below reference the current `main` HEAD; verify with `grep -n` first.

- [ ] **Step 1: Add the import + ref for reasoning state**

In `chat-workspace.tsx`, find the existing imports block (top of file). Add:

```ts
import { ReasoningBlock } from "./reasoning-block"
import {
  reduceReasoningEvents,
  forceFinishReasoning,
  type ReasoningState,
} from "./transports/reasoning"
```

Inside the `ChatMessages` component (find the existing `useState` declarations near `setIsLoading` ~L957), add:

```ts
const [reasoningByMessageId, setReasoningByMessageId] = useState<ReasoningState>(() => new Map())
```

- [ ] **Step 2: Replace the no-op reasoning cases with real handlers**

Find `case "reasoning-delta":` at ~L2110. Replace the entire block of L2107-L2115 (cases `thinking`, `reasoning-delta`, `thinking-done`) with:

```ts
case "thinking":
  // Provider-emitted "thinking" is a coarse signal — the per-message
  // reasoning blocks below carry the actual content.
  break
case "reasoning-start": {
  const messageId = (part.id as string | undefined) ?? "_pending"
  setReasoningByMessageId((s) =>
    reduceReasoningEvents(s, { type: "reasoning-start", messageId, now: Date.now() }),
  )
  break
}
case "reasoning-delta": {
  const messageId = (part.id as string | undefined) ?? "_pending"
  const delta = (part.delta as string) ?? ""
  if (delta) {
    setReasoningByMessageId((s) =>
      reduceReasoningEvents(s, { type: "reasoning-delta", messageId, delta }),
    )
  }
  break
}
case "reasoning-end": {
  const messageId = (part.id as string | undefined) ?? "_pending"
  setReasoningByMessageId((s) =>
    reduceReasoningEvents(s, { type: "reasoning-end", messageId, now: Date.now() }),
  )
  break
}
case "thinking-done":
  // No-op — we use reasoning-end (carries the part id) for finalization.
  break
```

- [ ] **Step 3: Reassign `_pending` to the real assistant message id on `tool-output-available` / first `text-delta`**

AI SDK v6 sometimes emits reasoning before the message id is finalized. We capture under `_pending`, then re-key as soon as we know the assistant message id.

Find the section right after the `text-delta` case (~L2117) and add a small re-keying helper. After the existing `text-delta` handler:

```ts
case "text-delta":
  assistantContent += (part.delta as string) || ""
  // First text token — if we have a _pending reasoning entry, rebind it
  // to the streaming message id so renderer mounts under the right msg.
  if (assistantMessageId) {
    setReasoningByMessageId((s) => {
      if (!s.has("_pending")) return s
      const next = new Map(s)
      const entry = next.get("_pending")!
      next.delete("_pending")
      next.set(assistantMessageId, entry)
      return next
    })
  }
  break
```

`assistantMessageId` is the existing variable used elsewhere in the same scope — verify it's in scope; if not, fall back to using `chat.messages[chat.messages.length - 1]?.id` inside a `useRef` snapshot. **Do NOT proceed past this step without confirming `assistantMessageId` is in scope.**

- [ ] **Step 4: Force-finish reasoning on stream end (success + abort)**

Find the existing stream catch/finally block (~L2499-L2523, the "AbortError guard — skip toast" area). After `setIsStreaming(false)`, add:

```ts
setReasoningByMessageId((s) => forceFinishReasoning(s, Date.now()))
```

Add the same line in the success path right after the stream-loop exits cleanly (search for the corresponding `setIsStreaming(false)` in the non-catch path).

- [ ] **Step 5: Mount `<ReasoningBlock>` in the message bubble**

Find the message render block (~L553 area) where `<TypingIndicator />` is currently rendered conditionally on `isLoadingMessage`. Just before the existing `{isLoadingMessage ? (<TypingIndicator />) : ...}` ternary, add:

```tsx
{!isUser && (() => {
  const live = reasoningByMessageId.get(message.id) ?? reasoningByMessageId.get("_pending")
  const persisted = (() => {
    // Hydrate from message.metadata.reasoning on history reload.
    const meta = (message as unknown as { metadata?: { reasoning?: { text: string; durationMs: number } } }).metadata
    return meta?.reasoning
  })()
  if (live) {
    return (
      <ReasoningBlock
        text={live.text}
        finished={live.finished}
        durationMs={live.durationMs}
      />
    )
  }
  if (persisted) {
    return (
      <ReasoningBlock
        text={persisted.text}
        finished={true}
        durationMs={persisted.durationMs}
      />
    )
  }
  return null
})()}
```

- [ ] **Step 6: Adjust the `isLoadingMessage` gate so TypingIndicator yields to ReasoningBlock**

Find `const isLoadingMessage =` at ~L455. Change from:

```ts
const isLoadingMessage =
  isLoading &&
  isLastMessage &&
  message.role === "assistant" &&
  !rawContent
```

To:

```ts
const isLoadingMessage =
  isLoading &&
  isLastMessage &&
  message.role === "assistant" &&
  !rawContent &&
  !reasoningByMessageId.has(message.id) &&
  !reasoningByMessageId.has("_pending")
```

- [ ] **Step 7: Manual smoke-test in dev**

```bash
bun dev
```

Open a chat with an assistant configured to use a reasoning model (`anthropic/claude-3.7-sonnet:thinking` or `deepseek/deepseek-r1` via OpenRouter). Send: "Why is the sky blue? Walk through your reasoning."

Verify:
- TypingIndicator shows briefly (pre-stream)
- ReasoningBlock appears in the bubble while reasoning streams (italic gray text accumulating, spinner)
- After reasoning ends, block collapses to "Reasoned · …s · … chars" chip
- Final response text appears below the chip
- Click chip → expands again, showing full reasoning text

If the model never emits reasoning, the block never mounts (regression check). Test this with a non-reasoning model (e.g., `xiaomi/mimo-v2-flash`) — assert that nothing changes vs current behavior.

- [ ] **Step 8: Commit**

```bash
git add src/features/conversations/components/chat/chat-workspace.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): wire reasoning SSE handlers + mount ReasoningBlock

- replace no-op cases at L2107-L2115 with reduceReasoningEvents-backed handlers covering reasoning-start/delta/end
- _pending bucket holds reasoning emitted before the assistant message id is finalized; re-keyed on first text-delta
- TypingIndicator yields to ReasoningBlock once reasoning starts (no double indicator)
- force-finish on stream end + abort closes any in-flight entry truthfully
- bubble renders live reasoning when present, falls back to persisted reasoning from metadata on history hydrate
EOF
)"
```

---

## Task 4: Mirror reasoning handlers in polling transport

**Files:**
- Modify: `src/features/conversations/components/chat/transports/polling.ts`

The digital-employee chat surface uses a polling transport instead of SSE. Mirror the same handlers via the shared reducer so reasoning works there too — even if no current digital-employee model emits reasoning, this future-proofs the transport.

- [ ] **Step 1: Update the reducer signature to accept reasoning state**

```ts
// src/features/conversations/components/chat/transports/polling.ts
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

  for (const evt of params.events) {
    switch (evt.type) {
      case "thinking":
      case "thinking-done":
        break
      case "reasoning-start":
        reasoning = reduceReasoningEvents(reasoning, {
          type: "reasoning-start",
          messageId: (evt.data.id as string | undefined) ?? "_pending",
          now: now(),
        })
        break
      case "reasoning-delta": {
        const delta = (evt.data.delta as string) ?? ""
        if (delta) {
          reasoning = reduceReasoningEvents(reasoning, {
            type: "reasoning-delta",
            messageId: (evt.data.id as string | undefined) ?? "_pending",
            delta,
          })
        }
        break
      }
      case "reasoning-end":
        reasoning = reduceReasoningEvents(reasoning, {
          type: "reasoning-end",
          messageId: (evt.data.id as string | undefined) ?? "_pending",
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
```

- [ ] **Step 2: Update every caller of `reduceEmployeePollEvents` to pass + receive `reasoning`**

```bash
grep -rn "reduceEmployeePollEvents" src/ --include="*.ts" --include="*.tsx"
```

For each callsite, supply `reasoning: reasoningStateRef.current` (if a state ref exists) or `new Map()` initially, and propagate the returned `reasoning` back into the holder. **Do not skip a caller** — TypeScript will fail compilation if the new field is missing.

- [ ] **Step 3: Typecheck**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "polling|reasoning" | head
```

Expected: zero errors related to these files. Pre-existing unrelated errors are fine.

- [ ] **Step 4: Commit**

```bash
git add src/features/conversations/components/chat/transports/polling.ts \
        $(grep -rln "reduceEmployeePollEvents" src/ --include="*.ts" --include="*.tsx")
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): mirror reasoning handlers in polling transport

- digital-employee polling transport now forwards reasoning-start/delta/end through the shared reduceReasoningEvents reducer
- callers extended to thread reasoning state in/out (TypeScript-enforced; no caller can skip)
- no behavioural change today — current digital-employee runtimes don't emit reasoning, but the parity prevents drift when they do
EOF
)"
```

---

## Task 5: Persist reasoning into `metadata.reasoning` on assistant message save

**Files:**
- Modify: `src/features/conversations/sessions/service.ts:341-389` (`addDashboardChatSessionMessages`)
- Modify: client-side caller that POSTs the assistant message to the API (find via grep — usually `chat-workspace.tsx` `onFinish` or the `useChatSessions` hook)

- [ ] **Step 1: Extend `addDashboardChatSessionMessages` accepted shape**

In `service.ts`, change the inline message type in `addDashboardChatSessionMessages` to also accept a `reasoning` field that gets folded into `metadata`:

```ts
// in service.ts:341 area, inside addDashboardChatSessionMessages
const createdMessages = (await createDashboardMessages(
  messages.map((message: {
    id?: string
    role: "user" | "assistant"
    content: string
    replyTo?: string
    editHistory?: Array<{ content: string; assistantResponse?: string; editedAt: string }>
    sources?: Array<{ title: string; content: string; similarity?: number }>
    metadata?: Record<string, unknown>
    reasoning?: { text: string; durationMs: number }  // NEW
  }) => ({
    id: message.id,
    sessionId: params.sessionId,
    role: message.role,
    content: message.content,
    replyTo: message.replyTo,
    editHistory: message.editHistory,
    sources: message.sources,
    metadata: message.reasoning
      ? { ...(message.metadata ?? {}), reasoning: message.reasoning }
      : message.metadata,
  }))
)) as DashboardChatSessionMessageRow[]
```

- [ ] **Step 2: Pass reasoning from client when saving assistant messages**

Find the chat-workspace `onFinish` callback (~L1152 area where `useChat({ id: session?.id, onFinish: ... })` is set) and the `addDashboardChatSessionMessages` POST. The save path goes via `useChatSessions` hook's `onUpdateSession` → eventually the API. Find the actual `fetch("/api/dashboard/chat/sessions/{id}/messages"...)` call and add reasoning when role=assistant:

```bash
grep -rn "POST.*messages\|sessions.*messages\|addMessages" src/hooks/ src/features/conversations/ --include="*.ts" --include="*.tsx" | head
```

At that callsite, when constructing the assistant message body, pull from the local `reasoningByMessageId.get(messageId)` and include as:

```ts
{
  role: "assistant",
  content: assistantContent,
  // ... existing fields ...
  ...(reasoningEntry && reasoningEntry.text.length > 0 && reasoningEntry.finished
    ? {
        reasoning: {
          text: reasoningEntry.text,
          durationMs: reasoningEntry.durationMs ?? 0,
        },
      }
    : {}),
}
```

The `reasoningEntry` is from the same `reasoningByMessageId` map declared in Task 3. Wire it via a closure or ref captured at save time.

- [ ] **Step 3: Verify history hydration in service.ts return shape**

`getDashboardChatSession` (service.ts ~L237) returns messages with `metadata` already round-tripped — no new code needed. Verify by grepping:

```bash
grep -nE "formatMessage\(|metadata: message.metadata" src/features/conversations/sessions/service.ts | head
```

If `formatMessage` already passes `metadata` through, hydration works automatically. If not, add it.

- [ ] **Step 4: Manual reload smoke-test**

In dev, after a reasoning message is shown live (Task 3 step 7):
1. Hard refresh the browser
2. Open the same chat from history
3. Verify the reasoning chip appears collapsed under the assistant message with the same duration text

If the chip doesn't appear, check the network response for `/api/dashboard/chat/sessions/{id}` — `messages[i].metadata.reasoning` should be present.

- [ ] **Step 5: Commit**

```bash
git add src/features/conversations/sessions/service.ts \
        $(grep -rln "addDashboardChatSessionMessages\|sessions.*messages" src/hooks/ src/features/conversations/ --include="*.ts" --include="*.tsx" | xargs)
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): persist reasoning into message metadata for history hydrate

- addDashboardChatSessionMessages accepts a reasoning { text, durationMs } and folds it into metadata.reasoning on save
- client onFinish path includes reasoning when the assistant message had a finished reasoning entry; otherwise omits the field (no key in payload)
- getDashboardChatSession already returns metadata as-is; bubble's history-hydrate path in chat-workspace reads metadata.reasoning to mount a collapsed ReasoningBlock
- no Prisma schema change — reuses the existing DashboardMessage.metadata Json column
EOF
)"
```

---

## Task 6: Final verification + cleanup

- [ ] **Step 1: Run the full chat suite**

```bash
bun run vitest run tests/unit/features/conversations/ 2>&1 | tail -10
```

Expected: all green.

- [ ] **Step 2: Typecheck across the project**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -vE "(chat-public/service\.ts:256|tools/service\.test\.ts|create-artifact-resolve\.test\.ts|update-artifact\.test\.ts)" | grep -E "error TS" | head
```

The grep ignores pre-existing unrelated errors documented earlier in the codebase. Output should be empty (no new errors from this work).

- [ ] **Step 3: Run dev server, manual cross-model E2E**

```bash
bun dev
```

Test matrix (3 models, ~5 minutes):

| Model | Configure assistant with | Expected behavior |
|---|---|---|
| `anthropic/claude-3.7-sonnet:thinking` (or current Claude with reasoning enabled) | reasoning support | ReasoningBlock streams live, collapses to chip |
| `deepseek/deepseek-r1` | reasoning support (DeepSeek emits reasoning by default) | Same — streams live, collapses |
| `xiaomi/mimo-v2-flash` | non-reasoning | No ReasoningBlock; existing TypingIndicator + text behave exactly as before |

Reload chat after each — confirm the persisted chip rehydrates for the first two models, and that the third model's history is unchanged.

- [ ] **Step 4: Branch summary commit**

If any small polish changes came out of E2E (e.g., a tooltip on the chip, a font-size tweak), commit them as a final small commit:

```bash
git add -p  # interactively stage polish bits
git commit-sulthan -m "polish(chat): minor reasoning-block tweaks from E2E"
```

If no polish needed, skip this step.

- [ ] **Step 5: PR-ready check**

```bash
git log --oneline main..HEAD
```

Expected commit list (5-6 commits):
1. `feat(chat): add reasoning event reducer`
2. `feat(chat): add ReasoningBlock component`
3. `feat(chat): wire reasoning SSE handlers + mount ReasoningBlock`
4. `feat(chat): mirror reasoning handlers in polling transport`
5. `feat(chat): persist reasoning into message metadata for history hydrate`
6. (optional) `polish(chat): minor reasoning-block tweaks from E2E`

Don't push or open the PR — leave that to the user's call.

---

## Self-review (run after the plan is written, fix inline)

**Spec coverage:**
- Spec §3 decision C (hybrid scope) → covered: Task 3 wires reasoning passthrough, no new server events ✓
- Spec §3 decision A (inline collapsible card layout) → covered: Task 2 component + Task 3 mount location ✓
- Spec §3 decision A (skip pre-stream gap) → covered: no server changes anywhere in the plan ✓
- Spec §3 decision B (persisted-collapsed) → covered: Task 5 persistence + Task 3 step 5 hydration mounts collapsed by default ✓
- Spec §4.5 error handling cases → covered: Task 1 reducer (defensive ignore stray delta, force-finish), Task 2 (empty-after-finish renders null), Task 3 step 4 (force-finish on stream end + abort) ✓
- Spec §4.6 testing → covered: Tasks 1 + 2 unit tests, Task 3 step 7 + Task 6 step 3 manual E2E across 3 models ✓
- Spec §5 verifications → resolved at plan-write (header notes) ✓

**Placeholder scan:** every code block contains the actual code; commit messages are written; commands and expected output stated; no "TBD" / "TODO" / "fill in details".

**Type consistency:** `ReasoningEntry` / `ReasoningState` / `ReasoningEvent` shape is defined once in Task 1 and used identically in Tasks 2/3/4/5. The `metadata.reasoning` shape `{ text: string; durationMs: number }` is consistent across Tasks 3 (read), 5 (write).

**Scope check:** single-PR sized — ~6 small files, ~2 days estimate matches spec §7.
