# Realtime Chat Activity — Design

**Status:** Approved 2026-04-29 (decisions C / A / A / B from brainstorming).
**Author:** Claude (brainstorming session, user-delegated final calls).
**Goal:** Replace the dull "Thinking..." typing indicator with live, contextual activity that mirrors Claude.ai's chat UX — without server-side instrumentation overhead.

---

## 1. Problem

`chat-workspace.tsx` currently shows `<TypingIndicator />` ("Thinking..." + dot animation) whenever the assistant is streaming with no rendered text yet. The infrastructure already exists for rich tool-call rendering via `<ToolCallIndicator>` (1267 LoC of polished cards for `web_search`, `code_interpreter`, `show_to_user`, plus a generic indicator), but **two classes of activity are invisible**:

1. **Reasoning text** — models that emit reasoning content (Claude 3.7+ Sonnet, DeepSeek-R1, o1 family via OpenRouter) stream `reasoning-delta` SSE parts that are received and **dropped on the floor** at `chat-workspace.tsx:2110-2112` (handler is a literal `// Keep spinner active; no direct text append in bubble.` no-op).
2. **Long-running pre-text gaps** — for any model, the period between user submit and the first text/tool/reasoning token shows only typing dots. Nothing else is acceptable in scope (decision A — see §3).

For models without tools AND without reasoning emission, the bubble stays at "Thinking..." for the entire pre-text duration, then jumps to text. That's the dull experience the user is complaining about.

## 2. Goals / non-goals

**Goals:**
- Surface model-emitted reasoning text live during streaming.
- Persist reasoning so reloading old chats can replay it (collapsed by default).
- Match Claude.ai's reasoning-block aesthetic: inline collapsible card above the response.
- Zero regression for models without reasoning support — fall back cleanly to existing typing indicator + tool indicators.

**Non-goals:**
- No new server-side progress events (RAG retrieval, memory recall, model connection status). Decision A locked this out for scope.
- No changes to existing tool-call indicator UI — already polished, untouched.
- No multi-step orchestration display ("step 1/3" counters) — out of scope.
- No reasoning enable/disable toggle per assistant — always on if model emits.

## 3. Decisions (locked from brainstorming)

| Decision | Choice | Rationale |
|---|---|---|
| Scope / fidelity | **C — Hybrid** | Reasoning blocks for models that emit (covers the visible-activity gap); fallback to existing typing indicator otherwise. No new orchestration. |
| Reasoning block layout | **A — Inline collapsible card** | Soft border, expanded while streaming, collapsed after with summary chip. Familiar from Claude.ai. |
| Pre-stream gap | **A — Skip** | Server emits no extra status events. Pre-stream stays as typing dots (matches Claude.ai behavior). |
| Persistence | **B — Persisted, collapsed by default** | Reasoning written to `message.parts[]` (already the AI SDK v6 default behavior); on history reload renders as collapsed chip with stored duration. User can expand. |

## 4. Architecture

### 4.1 Data flow

```
[Model emits reasoning + tool calls + text]
        │
        ▼
streamText({ ... })  in src/features/chat-public/service.ts:955
        │
        ▼
result.toUIMessageStreamResponse()  ← already includes reasoning parts in AI SDK v6
        │
        ▼ SSE: reasoning-start / reasoning-delta / reasoning-end / text-delta / tool-* parts
consumeSseChunk()  in src/features/conversations/components/chat/transports/sse.ts
        │
        ▼ parsed parts
switch in chat-workspace.tsx
        │
        ├── reasoning-start  → reasoningByMessageId.set(msgId, { text: "", finished: false, startedAt })
        ├── reasoning-delta  → append delta.text to entry.text (throttled to 30fps)
        ├── reasoning-end    → entry.finished = true; entry.durationMs = now - startedAt
        ├── text-delta       → existing handler (unchanged)
        └── tool-*           → existing handler (unchanged)
        │
        ▼
<ReasoningBlock /> reads from reasoningByMessageId(msg.id), renders accordingly
```

### 4.2 Three layers of work

| Layer | Change | LoC est. |
|---|---|---|
| **Server** | **Zero changes.** `result.toUIMessageStreamResponse()` already emits `reasoning-*` parts when the model returns them. OpenRouter passthrough exposes `reasoning_content` from supported models (Claude 3.7+ Sonnet, DeepSeek-R1, o1) as SDK reasoning parts automatically. | 0 |
| **Transport** | Add `reasoning-start`/`reasoning-delta`/`reasoning-end` handlers in (1) `chat-workspace.tsx` SSE switch (replacing the no-op at L2107-L2115) and (2) `transports/polling.ts` switch for digital-employee parity. | ~60 |
| **UI** | New `<ReasoningBlock>` component. Mounted in message bubble between `MessageReplyIndicator` and tool-call indicators. Streaming state: spinner + live italic text auto-expanded. Finished state: collapsed chip "Reasoned · 12s". Click toggles expanded view. | ~180 |
| **Persistence** | Verify `addDashboardChatSessionMessages` writes `parts` field. If not, add it — single Prisma field addition (`parts Json?`) and one new migration. Existing `metadata` field stays for non-parts metadata. | ~40 + 1 migration |

### 4.3 Components

**New:**
- `src/features/conversations/components/chat/reasoning-block.tsx` — `<ReasoningBlock>` component
  - Props: `{ text: string; finished: boolean; durationMs?: number; defaultExpanded?: boolean }`
  - Streaming state (`!finished`): expanded card, spinner icon, italic gray text appending live
  - Finished state (`finished && !expanded`): one-line chip with `Brain` icon + "Reasoned · {durationMs/1000}s · {text.length} chars" + chevron
  - Finished state (`finished && expanded`): expanded card, italic gray full text + collapse chevron
  - Style tokens: matches `ToolCallIndicator` aesthetic (`my-1.5`, `border border-border/40`, `bg-muted/30`, `chart-2` accent), framer-motion height transitions

**Modified:**
- `src/features/conversations/components/chat/chat-workspace.tsx`:
  - Add `reasoningByMessageId` state: `Map<string, { text: string; finished: boolean; startedAt: number; durationMs?: number }>` declared near `preStreamSnapshots` (L1940-area)
  - Replace `case "reasoning-delta":` no-op with full handler. Add `reasoning-start` and `reasoning-end` cases.
  - In the message render (L553-area, just before the `<TypingIndicator>` / tool-call section), mount `<ReasoningBlock>` if `reasoningByMessageId.get(message.id)` exists OR if `message.parts.find(p => p.type === "reasoning")` exists (history hydration).
  - Loading-message gate (L455-L459): now `isLoadingMessage = isLoading && isLastMessage && message.role === "assistant" && !rawContent && !reasoningByMessageId.has(message.id)`. Once reasoning starts, the typing indicator gives way to the reasoning block.

- `src/features/conversations/components/chat/transports/polling.ts`:
  - Mirror the same 3 cases in `reduceEmployeePollEvents` for digital-employee polling parity. Same per-message state append pattern.

- `src/features/conversations/sessions/repository.ts` + `service.ts`:
  - **If** the existing message persist path doesn't write `parts`, add a `parts: Json?` column to `DashboardMessage` model in `prisma/schema.prisma`, generate migration, and pass `message.parts` through in `addDashboardChatSessionMessages`. Existing tool-call rendering already implies `parts` is somehow available — must verify before deciding scope.

### 4.4 Persistence

- **AI SDK v6 default**: `useChat()` exposes `message.parts[]` containing `{ type: "reasoning", text, ... }` entries when the model emits reasoning. These are part of the canonical message shape.
- **DB**: store `message.parts` as JSON. Either reuse existing `metadata` JSONB field (simpler, no migration) or add dedicated `parts` JSONB field (cleaner separation). **Decide during implementation** based on what `addDashboardChatSessionMessages` currently does — verification step in plan.
- **History hydration**: `getDashboardChatSession` returns parts in the message shape; `<ReasoningBlock>` initializes from `parts.find(p => p.type === "reasoning")` when no live `reasoningByMessageId` entry exists.

### 4.5 Error handling

| Case | Handling |
|---|---|
| Model never emits reasoning | `reasoningByMessageId` stays empty for that msgId. `<ReasoningBlock>` never mounts. Existing typing indicator + tool indicators behave exactly as today. **Zero regression.** |
| Reasoning stream interrupted (network drop, abort) | `finished` stays false → spinner spins forever. Mitigation: on `setIsStreaming(false)` after stream cleanup (`chat-workspace.tsx` catch block ~L2499-L2523), iterate `reasoningByMessageId` and force `finished: true; durationMs = now - startedAt` for any in-flight entries. |
| Reasoning text empty after `reasoning-end` | Don't render the block at all. A collapsed chip with "Reasoned · 0s · 0 chars" is noise. |
| Model emits `reasoning-end` without prior `reasoning-start` | Treat as defensive: lazily initialize the entry, mark finished immediately, `durationMs = 0`. Don't render (zero-content rule above). |
| User aborts mid-stream | Same as network drop — force-finish in the catch block. Reasoning text up to abort is preserved (truthful). |

### 4.6 Testing

- **Unit (vitest + @testing-library/react)**: `tests/unit/chat/reasoning-block.test.tsx`
  - Renders streaming state with spinner + italic text
  - Renders finished collapsed chip with duration
  - Click chip → expanded
  - Click chevron → collapses again
  - Empty text + finished → renders nothing
- **Integration**: `tests/unit/chat/chat-workspace-reasoning.test.tsx`
  - Mock SSE stream emitting `reasoning-start` → 3 `reasoning-delta` chunks → `reasoning-end`
  - Assert `<ReasoningBlock>` mounts after first delta, text accumulates, transitions to collapsed after end
  - Mock interrupt mid-stream → assert force-finish behavior
- **Manual E2E**: dev server with assistant configured to use a Claude 3.7+ Sonnet or DeepSeek-R1 model; verify
  - Reasoning text streams live in the bubble
  - After response, block collapses with summary
  - Reload page → block hydrates as collapsed chip from persisted parts

## 5. Open verifications (resolve in plan, not here)

These are intentionally left for the implementation plan to verify against actual code, not assumed in the design:

1. Does `addDashboardChatSessionMessages` already persist `message.parts`? → drives whether a Prisma migration is needed.
2. Does the digital-employee chat surface (`/api/dashboard/digital-employees/[id]/chat`) emit reasoning parts? → drives whether `polling.ts` handler is reachable in practice or only forward-compat.
3. Which OpenRouter models in `lib/models/index.ts` actually emit reasoning today? → informs the manual E2E test list.

## 6. Out of scope

- New server-side progress events (RAG, memory, tool resolution). Locked out by decision A.
- Changes to existing `<ToolCallIndicator>` rendering. Already polished.
- Step counters / multi-phase orchestration display.
- User-configurable show/hide reasoning toggle.
- Reasoning truncation / summarization for very long thoughts.

## 7. Effort estimate

~2 days end-to-end, broken roughly: 0.5d spec verification + persistence path check, 0.5d `<ReasoningBlock>` component + tests, 0.5d transport handler wiring + integration test, 0.5d manual E2E across 2-3 reasoning models + polish.
