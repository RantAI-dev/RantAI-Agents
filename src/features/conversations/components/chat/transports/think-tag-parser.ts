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
