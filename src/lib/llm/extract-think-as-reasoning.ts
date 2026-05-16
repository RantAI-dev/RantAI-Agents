import type { TextStreamPart, ToolSet } from "ai"

/**
 * Reasoning models (MiniMax-M2.7, some o1-style providers, Gemini thinking
 * variants, Qwen-QwQ, DeepSeek-R1) emit chain-of-thought inside literal
 * `<think>...</think>` tags embedded in the text stream. This transform
 * extracts that content and re-emits it as proper AI SDK v6 reasoning
 * chunks (reasoning-start / reasoning-delta / reasoning-end) so downstream
 * consumers can treat `<think>`-style and native-reasoning (Claude
 * extended-thinking, o1) streams uniformly — the UI ThinkingBox renders
 * either source the same way.
 *
 * The earlier strip-think transform silently dropped the inner content to
 * avoid leaking raw reasoning into the answer body. This version routes
 * it to the reasoning channel instead, which the client surfaces in a
 * collapsible thinking panel rather than blending into the answer.
 *
 * Implementation notes:
 *   - Tags can split across stream chunks (e.g. "...<thi" then "nk>more")
 *     so we hold back up to 6 chars that could be a partial opener; the
 *     close-tag uses a 7-char horizon for "</think>".
 *   - When a `<think>` is open at stream end without a closer, we flush
 *     whatever is buffered as a final reasoning-delta and emit reasoning-end
 *     so the client sees a coherent (if truncated) reasoning block instead
 *     of a forever-open one.
 *   - Whitespace immediately after `</think>` is collapsed to a single
 *     blank line so the answer text doesn't start with awkward spacing.
 */

const OPEN_TAG = "<think>"
const CLOSE_TAG = "</think>"
const OPEN_PEEK = OPEN_TAG.length - 1 // 6 — biggest prefix that could start an opener
const CLOSE_PEEK = CLOSE_TAG.length - 1 // 7 — biggest prefix that could start a closer

/**
 * Factory matching AI SDK v6's StreamTextTransform shape:
 *   (options: { tools, stopStream }) => TransformStream<TextStreamPart, TextStreamPart>
 *
 * Pass into streamText({ experimental_transform: createExtractThinkTransform() }).
 */
export function createExtractThinkTransform<TOOLS extends ToolSet>() {
  return (_options: { tools: TOOLS; stopStream: () => void }) => {
    let inThink = false
    let reasoningId: string | null = null
    let buffer = ""
    let emittedAnything = false // gates the post-close whitespace collapse
    let lastTextTemplate: TextStreamPart<TOOLS> | null = null

    const enqueueText = (
      output: string,
      template: TextStreamPart<TOOLS>,
      controller: TransformStreamDefaultController<TextStreamPart<TOOLS>>,
    ) => {
      const part = template as unknown as { textDelta?: string; text?: string }
      const replaced =
        part.textDelta !== undefined
          ? ({ ...template, textDelta: output } as TextStreamPart<TOOLS>)
          : ({ ...template, text: output } as TextStreamPart<TOOLS>)
      controller.enqueue(replaced)
    }

    return new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      transform(chunk, controller) {
        // Pass through every non-text-delta chunk unchanged. Native reasoning
        // streams (Claude extended-thinking, o1) already arrive as
        // reasoning-{start,delta,end} so they flow through to the client as
        // a single uniform reasoning channel.
        if (chunk.type !== "text-delta") {
          controller.enqueue(chunk)
          return
        }

        lastTextTemplate = chunk
        // AI SDK v6 uses `text`, prior versions used `textDelta`. Tolerate both.
        const part = chunk as unknown as { textDelta?: string; text?: string }
        const deltaIn = part.textDelta ?? part.text ?? ""
        buffer += deltaIn

        let textOutput = ""
        let keepLooping = true

        while (keepLooping) {
          keepLooping = false
          if (!inThink) {
            const openIdx = buffer.indexOf(OPEN_TAG)
            if (openIdx === -1) {
              // No opener found. Emit all but the last OPEN_PEEK chars —
              // those could be the start of a tag we'll see complete next.
              if (buffer.length > OPEN_PEEK) {
                textOutput += buffer.slice(0, buffer.length - OPEN_PEEK)
                buffer = buffer.slice(buffer.length - OPEN_PEEK)
              }
            } else {
              // Emit any text before the opener as a text-delta first, so
              // the reasoning-start arrives strictly after the preceding
              // answer text (preserves stream ordering for clients that
              // multiplex by event type).
              textOutput += buffer.slice(0, openIdx)
              buffer = buffer.slice(openIdx + OPEN_TAG.length)
              if (textOutput) {
                enqueueText(textOutput, chunk, controller)
                emittedAnything = true
                textOutput = ""
              }
              inThink = true
              reasoningId = crypto.randomUUID()
              controller.enqueue({
                type: "reasoning-start",
                id: reasoningId,
              } as unknown as TextStreamPart<TOOLS>)
              keepLooping = true
            }
          } else {
            const closeIdx = buffer.indexOf(CLOSE_TAG)
            if (closeIdx === -1) {
              // No closer yet. Emit safe portion as reasoning-delta (held
              // back the last CLOSE_PEEK chars in case "</think>" is still
              // arriving).
              if (buffer.length > CLOSE_PEEK) {
                const reasoningOut = buffer.slice(0, buffer.length - CLOSE_PEEK)
                controller.enqueue({
                  type: "reasoning-delta",
                  id: reasoningId as string,
                  delta: reasoningOut,
                } as unknown as TextStreamPart<TOOLS>)
                buffer = buffer.slice(buffer.length - CLOSE_PEEK)
              }
            } else {
              // Emit everything before the closer as the final
              // reasoning-delta for this block, then reasoning-end.
              const reasoningOut = buffer.slice(0, closeIdx)
              if (reasoningOut) {
                controller.enqueue({
                  type: "reasoning-delta",
                  id: reasoningId as string,
                  delta: reasoningOut,
                } as unknown as TextStreamPart<TOOLS>)
              }
              controller.enqueue({
                type: "reasoning-end",
                id: reasoningId as string,
              } as unknown as TextStreamPart<TOOLS>)
              reasoningId = null
              buffer = buffer.slice(closeIdx + CLOSE_TAG.length)
              inThink = false
              // Models typically emit "\n\n" right after </think>. Collapse
              // any leading whitespace so the answer doesn't start with a
              // blank line; preserve a single blank-line boundary only if
              // we've already emitted text before this think block.
              const leadingWs = buffer.match(/^\s+/)
              if (leadingWs) {
                buffer = buffer.slice(leadingWs[0].length)
                if (emittedAnything) {
                  textOutput += "\n\n"
                }
              }
              keepLooping = true
            }
          }
        }

        if (textOutput) {
          emittedAnything = true
          enqueueText(textOutput, chunk, controller)
        }
      },
      flush(controller) {
        // Drain any text-side buffer at stream end. We held back OPEN_PEEK
        // chars in case a tag was forming — none did, so emit them.
        if (!inThink && buffer.length) {
          if (lastTextTemplate) {
            enqueueText(buffer, lastTextTemplate, controller)
          } else {
            controller.enqueue({
              type: "text-delta",
              textDelta: buffer,
            } as unknown as TextStreamPart<TOOLS>)
          }
          buffer = ""
        }
        // Stream ended with an unclosed <think>. Flush the buffered reasoning
        // and close the block so the client sees a coherent (if truncated)
        // reasoning chunk instead of leaving the channel forever-open.
        if (inThink && reasoningId) {
          if (buffer.length) {
            controller.enqueue({
              type: "reasoning-delta",
              id: reasoningId,
              delta: buffer,
            } as unknown as TextStreamPart<TOOLS>)
          }
          controller.enqueue({
            type: "reasoning-end",
            id: reasoningId,
          } as unknown as TextStreamPart<TOOLS>)
        }
      },
    })
  }
}
