/**
 * The AI checker: the base 8B model (no adapter) answers each new question
 * itself — passage plus question, WITHOUT the key — naming every option that is
 * correct according to the passage. The question passes only if that set equals
 * the key exactly. It catches what the word checks cannot: a key that does not
 * follow from the passage, and another option that is also true.
 *
 * Calibrated in the reference mockup (src/lib/pemeriksaAI.ts) on 928
 * blind-judged questions: drops 3% of good questions and 54% of bad ones
 * (single 2% vs 56%, story 7% vs 27%, multi 0% vs 78%). Prompt quoted verbatim.
 *
 * A failed checker call KEEPS the question: a broken checker must not stop a
 * practice session.
 */
import type { ChatMessage } from "./client"
import type { AdapterSoal } from "./generate-contract"

export const CHECKER_SYSTEM =
  "Kamu pemeriksa soal pilihan ganda untuk siswa SMP. Nilailah HANYA berdasarkan bacaan yang diberikan, " +
  "bukan pengetahuan umummu."

export const CHECKER_VARIATION_SYSTEM =
  "Kamu pemeriksa soal pilihan ganda untuk siswa di Indonesia. Periksa kebenaran setiap pilihan berdasarkan " +
  "materi buku yang diberikan serta kaidah ilmu, perhitungan, atau tata bahasa yang baku. Pastikan tepat pilihan " +
  "yang benar secara konsep/perhitungan/bahasa, dan kosongkan jika tidak ada jawaban yang benar."

export const CHECKER_SCHEMA = {
  type: "object",
  properties: { benar: { type: "array", items: { type: "string", enum: ["A", "B", "C", "D"] }, minItems: 0, maxItems: 4 } },
  required: ["benar"],
  additionalProperties: false,
}

export function checkerUserMessage(s: AdapterSoal, passage: string): string {
  const soal =
    (s.skenario ? `Skenario: ${s.skenario}\n` : "") +
    `Pertanyaan: ${s.pertanyaan}\n` +
    ["A", "B", "C", "D"].map((l) => `${l}. ${s.opsi[l]}`).join("\n")
  return (
    `Bacaan:\n${passage}\n\nSoal:\n${soal}\n\nSebutkan SEMUA huruf pilihan yang benar menurut bacaan. Bisa satu, bisa lebih ` +
    "dari satu. Jika tidak ada pilihan yang benar menurut bacaan, kosongkan."
  )
}

export function checkerVariationUserMessage(s: AdapterSoal, passage: string): string {
  const soal =
    (s.skenario ? `Skenario: ${s.skenario}\n` : "") +
    `Pertanyaan: ${s.pertanyaan}\n` +
    ["A", "B", "C", "D"].map((l) => `${l}. ${s.opsi[l]}`).join("\n")
  return (
    `Materi buku acuan:\n${passage}\n\nSoal penerapan:\n${soal}\n\nSebutkan SEMUA huruf pilihan yang benar secara konsep, ` +
    "perhitungan, atau bahasa sesuai materi bab tersebut. Bisa satu, bisa lebih dari satu. Jika tidak ada yang benar, kosongkan."
  )
}

/** Compare the checker's reply with the key. null reply (call failed or unparsable) passes. */
export function judgeChecker(reply: string | null, key: string[]): { ok: boolean; answer: string[] | null } {
  if (reply === null) return { ok: true, answer: null }
  let answer: string[]
  try {
    const benar = (JSON.parse(reply) as { benar?: unknown }).benar
    if (!Array.isArray(benar)) return { ok: true, answer: null }
    answer = [...new Set(benar.filter((x): x is string => typeof x === "string"))].sort()
  } catch {
    return { ok: true, answer: null }
  }
  const sorted = [...key].sort()
  return { ok: answer.length === sorted.length && answer.every((l, i) => l === sorted[i]), answer }
}

/** Call settings for the checker: deterministic, and the reply is a handful of letters. */
export const CHECKER_CALL = { temperature: 0, maxTokens: 60, schemaName: "periksa", schema: CHECKER_SCHEMA, timeoutMs: 20_000 }

export function checkerMessages(s: AdapterSoal, passage: string, mode: "strict" | "variation" = "strict"): ChatMessage[] {
  return mode === "variation"
    ? [{ role: "system", content: CHECKER_VARIATION_SYSTEM }, { role: "user", content: checkerVariationUserMessage(s, passage) }]
    : [{ role: "system", content: CHECKER_SYSTEM }, { role: "user", content: checkerUserMessage(s, passage) }]
}

/**
 * Run the checker through `call` (one structured chat call returning the reply
 * text, or null on failure) and judge the reply against the key.
 */
export function aiCheck(
  call: (messages: ChatMessage[], opts: typeof CHECKER_CALL) => Promise<string | null>,
  s: AdapterSoal,
  passage: string,
  mode: "strict" | "variation" = "strict",
): Promise<{ ok: boolean; answer: string[] | null }> {
  return call(checkerMessages(s, passage, mode), CHECKER_CALL).then((reply) => judgeChecker(reply, s.kunci))
}

export function checkerBatchSchema(count: number) {
  return {
    type: "object",
    properties: {
      benar: {
        type: "array",
        minItems: count,
        maxItems: count,
        items: {
          type: "array",
          items: { type: "string", enum: ["A", "B", "C", "D"] },
          minItems: 0,
          maxItems: 4,
        },
      },
    },
    required: ["benar"],
    additionalProperties: false,
  }
}

export function checkerBatchMessages(
  items: AdapterSoal[],
  passage: string,
  mode: "strict" | "variation" = "strict",
): ChatMessage[] {
  const blocks = items
    .map((s, idx) => {
      const soal =
        (s.skenario ? `Skenario: ${s.skenario}\n` : "") +
        `Pertanyaan: ${s.pertanyaan}\n` +
        ["A", "B", "C", "D"].map((l) => `${l}. ${s.opsi[l]}`).join("\n")
      return `Soal ${idx + 1}:\n${soal}`
    })
    .join("\n\n")
  if (mode === "variation") {
    return [
      { role: "system", content: CHECKER_VARIATION_SYSTEM },
      {
        role: "user",
        content:
          `Materi buku acuan:\n${passage}\n\n${blocks}\n\n` +
          `Untuk setiap soal (urut Soal 1 sampai Soal ${items.length}), sebutkan SEMUA huruf pilihan yang benar secara konsep, ` +
          "perhitungan, atau bahasa sesuai materi bab tersebut. Bisa satu, bisa lebih dari satu. Kosongkan daftar jika tidak ada yang benar.",
      },
    ]
  }
  return [
    { role: "system", content: CHECKER_SYSTEM },
    {
      role: "user",
      content:
        `Bacaan:\n${passage}\n\n${blocks}\n\n` +
        `Untuk setiap soal (urut Soal 1 sampai Soal ${items.length}), sebutkan SEMUA huruf pilihan yang benar menurut bacaan. ` +
        "Bisa satu, bisa lebih dari satu. Jika tidak ada pilihan yang benar menurut bacaan, kosongkan daftarnya.",
    },
  ]
}

export function judgeCheckerBatch(
  reply: string | null,
  keys: string[][],
): Array<{ ok: boolean; answer: string[] | null }> {
  const failOpen = () => keys.map(() => ({ ok: true, answer: null as string[] | null }))
  if (reply === null) return failOpen()
  let list: unknown
  try {
    list = (JSON.parse(reply) as { benar?: unknown }).benar
  } catch {
    return failOpen()
  }
  if (!Array.isArray(list) || list.length !== keys.length) return failOpen()
  return keys.map((key, i) => {
    const entry = list[i]
    if (!Array.isArray(entry)) return { ok: true, answer: null }
    const answer = [...new Set(entry.filter((x): x is string => typeof x === "string"))].sort()
    const sorted = [...key].sort()
    return { ok: answer.length === sorted.length && answer.every((l, j) => l === sorted[j]), answer }
  })
}

export type CheckerCallOpts = {
  temperature: number
  maxTokens: number
  schemaName: string
  schema: unknown
  timeoutMs: number
}

/**
 * Verify 1..N questions that share the same passage in a single structured call.
 * For N === 1, delegates to `aiCheck` unchanged. Cuts checker LLM calls and
 * passage prefill tokens by up to 3x when questions are packed 3 per passage.
 */
export async function aiCheckBatch(
  call: (messages: ChatMessage[], opts: CheckerCallOpts) => Promise<string | null>,
  items: AdapterSoal[],
  passage: string,
  mode: "strict" | "variation" = "strict",
): Promise<Array<{ ok: boolean; answer: string[] | null }>> {
  if (items.length === 0) return []
  if (items.length === 1) return [await aiCheck(call, items[0], passage, mode)]
  const opts: CheckerCallOpts = {
    temperature: 0,
    maxTokens: 24 + 28 * items.length,
    schemaName: "periksa_batch",
    schema: checkerBatchSchema(items.length),
    timeoutMs: 20_000,
  }
  return judgeCheckerBatch(await call(checkerBatchMessages(items, passage, mode), opts), items.map((s) => s.kunci))
}
