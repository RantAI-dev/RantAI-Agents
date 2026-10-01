import { z } from "zod"

export const V1ChatCompletionSchema = z.object({
  model: z.string().optional(),
  messages: z.array(
    z.object({
      role: z.enum(["system", "user", "assistant"]),
      content: z.string(),
    })
  ).min(1),
  stream: z.boolean().optional().default(false),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().optional(),
  top_p: z.number().min(0).max(1).optional(),
  thread_id: z.string().optional(),
  /**
   * Send the images an answer cites in the same response.
   *
   * An answer points at a book figure with `[figure:N]`. By default the client
   * resolves that itself from `sources[N-1]`. With this set, each cited image
   * arrives downscaled and base64-encoded: on a stream, as a `figure` frame
   * right after the text that completes the tag; otherwise in a top-level
   * `figures` array. Only cited figures are sent, and at most a handful per
   * answer.
   */
  inline_figures: z.boolean().optional(),
})

export type V1ChatCompletionInput = z.infer<typeof V1ChatCompletionSchema>
