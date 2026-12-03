/**
 * Building a verified practice set from per-topic book passages.
 *
 * The flow of the reference mockup (src/lib/latihanCampur.ts, latihanV10.ts):
 *  1. Plan one slot per question (topic × type), group the slots, run all
 *     groups in parallel.
 *  2. Within a group, spread its questions over different passages, at most
 *     three per call, one passage per call; refill near-duplicates from other
 *     passages.
 *  3. Verify each question: the free word checks first, then the AI checker on
 *     what survives, all in parallel. Drop duplicates across the whole set.
 *  4. A rejected question leaves the set; short groups are generated again, up
 *     to 3 rounds in total. A set still short after that is delivered short.
 *
 * Model calls are injected (`deps`) so the flow is testable without a model.
 */
import {
  checkAmbiguous, checkForeignLanguageRelevance, checkFormat, checkKeySupported, checkNotGiveaway, checkNotMetaQuestion, checkTwinKeys, ensurePickTwo, isDuplicate, varyNames,
} from "./checks"
import { cleanQuestion, isMultiTipe, MAX_PER_CALL, shuffleOptions, type AdapterSoal, type AdapterTipe } from "./generate-contract"
import { groupSlots, planSlots, shuffle, splitCalls } from "./plan"
import type { PracticeType, RejectionReason } from "./types"

export interface Passage {
  title: string
  section: string | null
  text: string
}

export interface TopicMaterial {
  topic: string
  passages: Passage[]
}

/** Marks an adapter call that did not come back with a usable reply. */
export interface AdapterCallFailure {
  failure: "timeout" | "error"
}

const isFailure = (r: unknown): r is AdapterCallFailure =>
  typeof r === "object" && r !== null && "failure" in (r as Record<string, unknown>)

export type GenerationMode = "strict" | "variation"

export interface EngineDeps {
  /**
   * One adapter call: `n` questions of `tipe` from one passage. null = unusable
   * reply; `{ failure }` = the call itself failed (timeout or error). The
   * `signal` (present when the route wired the request's) aborts the call on
   * a client disconnect and is safe to ignore.
   * `mode` is `"strict"` on Round 1 and `"variation"` on Round 2+ fallback.
   */
  generate: (
    tipe: AdapterTipe,
    n: number,
    passage: string,
    signal?: AbortSignal,
    mode?: GenerationMode,
    topic?: string,
  ) => Promise<AdapterSoal[] | null | AdapterCallFailure>
  /** The AI checker, or null to skip it (not configured). */
  check: ((s: AdapterSoal, passage: string, mode?: GenerationMode) => Promise<{ ok: boolean; answer: string[] | null }>) | null
  /** Optional passage-batched AI checker: verifies 1..3 questions from the same passage in one LLM call. */
  checkBatch?: ((items: AdapterSoal[], passage: string, mode?: GenerationMode) => Promise<Array<{ ok: boolean; answer: string[] | null }>>) | null
  rng?: () => number
}

/** Progress within generation: what is running and how much is already in. */
export interface EngineProgress {
  stage: "generating" | "checking"
  delivered: number
  adapter_calls: number
}

export interface AcceptedQuestion extends AdapterSoal {
  tipe: AdapterTipe
  topic: string
  passage: Passage
}

export interface RejectedExample {
  question: string
  key: string
  reason: RejectionReason
  detail: string
}

export interface EngineResult {
  questions: AcceptedQuestion[]
  adapterCalls: number
  /** Adapter calls that ended in a timeout (no reply at all). */
  adapterTimeouts: number
  /** Adapter calls that ended in an HTTP/network error. */
  adapterErrors: number
  checksRun: number
  rejected: Record<RejectionReason, number>
  rejectedExamples: RejectedExample[]
  /** True when the caller's AbortSignal fired and generation stopped early. */
  aborted: boolean
}

/** Rounds in total: the first plus at most two replacement rounds. */
export const MAX_ROUNDS = 3

type Group = { topic: TopicMaterial; tipe: AdapterTipe; n: number; used: Map<Passage, number> }
type Candidate = AdapterSoal & { passage: Passage }

export async function buildPracticeSet(
  args: {
    topics: TopicMaterial[]
    count: number
    type: PracticeType
    verify: boolean
    /** Optional subject name so subject-specific relevance checks can run. */
    mapel?: string | null
    /** Optional soft wall-clock deadline (ms): if elapsed and we already hold
     *  at least 3 verified questions, skip extra rounds instead of risking FE timeout. */
    maxElapsedMs?: number
    /** Aborts further adapter calls when the client disconnects. */
    signal?: AbortSignal
    /** Optional; changes nothing when absent. */
    onProgress?: (info: EngineProgress) => void
  },
  deps: EngineDeps,
): Promise<EngineResult> {
  const rng = deps.rng ?? Math.random
  const topics = args.topics.filter((t) => t.passages.length > 0)
  const groups = groupSlots(planSlots(topics, args.count, args.type, rng), (t) => t.topic)

  // Each topic's passages are shuffled once and handed out in order, so
  // different types of the same topic use different passages.
  const queue = new Map(topics.map((t) => [t.topic, shuffle(t.passages, rng)]))
  const position = new Map<string, number>()
  const takePassages = (t: TopicMaterial, n: number): Passage[] => {
    const list = queue.get(t.topic)!
    const start = position.get(t.topic) ?? 0
    const taken = Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(start + i) % list.length])
    position.set(t.topic, start + taken.length)
    return taken
  }

  const rejected: Record<RejectionReason, number> = {
    format: 0, meta_question: 0, key_unsupported: 0, twin_keys: 0, ambiguous: 0, ai_checker: 0, duplicate: 0,
  }
  const rejectedExamples: RejectedExample[] = []
  const reject = (s: AdapterSoal, reason: RejectionReason, detail: string) => {
    rejected[reason]++
    if (rejectedExamples.length < 10) {
      rejectedExamples.push({
        question: s.pertanyaan,
        key: s.kunci.map((k) => `${k}. ${s.opsi[k]}`).join(" | "),
        reason,
        detail,
      })
    }
  }

  let adapterCalls = 0
  let adapterTimeouts = 0
  let adapterErrors = 0
  let checksRun = 0
  const accepted: AcceptedQuestion[] = []
  const usedNames = new Set<string>()

  // Progress: one event per stage change, plus one whenever the accepted
  // count moves. Absent callback = no work at all.
  let stage: EngineProgress["stage"] | null = null
  let lastDelivered = -1
  const emit = (s: EngineProgress["stage"]) => {
    if (!args.onProgress) return
    const delivered = accepted.length
    if (s === stage && delivered === lastDelivered) return
    stage = s
    lastDelivered = delivered
    args.onProgress({ stage: s, delivered, adapter_calls: adapterCalls })
  }

  /** One group's questions, spread over passages, near-duplicates refilled.
   *  `spare` adds parallel buffer candidates on Round 1 so 1-2 checker rejections
   *  do not force a second round (halving 5-question latency from ~25 s to ~10-14 s). */
  async function generateGroup(g: Group, spare = 0, mode: GenerationMode = "strict"): Promise<Candidate[]> {
    const target = g.n + spare
    // Pack up to MAX_PER_CALL (3) questions per passage on medium/large sets so
    // a 15-question request fires ~6 calls instead of 12 (cutting vLLM load in half
    // while still spreading across distinct passages).
    const maxPassages = target <= 4 ? target : Math.max(4, Math.ceil(target / MAX_PER_CALL))
    const passages = takePassages(g.topic, maxPassages)
    const out: Candidate[] = []
    // Passages already tried in THIS generateGroup call (including timed-out ones),
    // so refill moves to a different passage instead of re-hammering the timed-out one.
    const triedInGroup = new Set<Passage>()
    // A passage counts as "used" for this group once a call actually returned
    // output (not on a transient timeout/error), so a transient timeout never
    // tricks the engine into declaring every passage exhausted.
    const markCall = (p: Passage) => {
      if (!g.used.has(p)) g.used.set(p, 0)
    }
    const take = (list: AdapterSoal[] | null, passage: Passage) => {
      for (const s of list ?? []) {
        if (out.some((x) => isDuplicate(x, s))) continue
        out.push({ ...s, passage })
      }
    }
    const call = async (passage: Passage, n: number): Promise<AdapterSoal[] | null> => {
      if (args.signal?.aborted) return null
      triedInGroup.add(passage)
      adapterCalls++
      // One retry: a broken or empty reply is usually gone on the second draw.
      // Skip the inline retry on timeout so one bad passage never burns 2x timeoutMs (60 s);
      // the refill / next round will try a different passage instead.
      const first = await deps.generate(g.tipe, n, passage.text, args.signal, mode, g.topic.topic)
      if (isFailure(first)) {
        first.failure === "timeout" ? adapterTimeouts++ : adapterErrors++
        if (first.failure === "timeout") return null
      } else {
        markCall(passage)
      }
      if (args.signal?.aborted) return null
      if (Array.isArray(first) && first.length) return first
      const second = await deps.generate(g.tipe, n, passage.text, args.signal, mode, g.topic.topic)
      if (isFailure(second)) {
        second.failure === "timeout" ? adapterTimeouts++ : adapterErrors++
      } else {
        markCall(passage)
      }
      return isFailure(second) ? null : second
    }
    const calls = splitCalls(target, passages.length, maxPassages)
    const firstRound = await Promise.all(calls.map((c) => call(passages[c.passage], c.n)))
    firstRound.forEach((list, i) => take(list, passages[calls[i].passage]))
    const all = queue.get(g.topic.topic)!
    /** Refill passages: ones not tried in this group yet, fewest-accepted otherwise. */
    const pickExtra = (): Passage => {
      const unused = all.filter((p) => !g.used.has(p) && !triedInGroup.has(p))
      if (unused.length > 0) {
        const p = unused[0]
        triedInGroup.add(p)
        return p
      }
      return [...all].sort((a, b) => (g.used.get(a) ?? 0) - (g.used.get(b) ?? 0))[0]
    }
    for (let round = 0; round < 2 && out.length < g.n && !args.signal?.aborted; round++) {
      const unusedCount = all.filter((p) => !g.used.has(p) && !triedInGroup.has(p)).length
      if (unusedCount === 0) break
      const before = out.length
      const missing = g.n - out.length
      const extraCount = Math.min(Math.max(1, Math.ceil(missing / MAX_PER_CALL)), unusedCount)
      const extra = Array.from({ length: extraCount }, () => pickExtra())
      const refillCalls = splitCalls(missing, extra.length, extra.length)
      const more = await Promise.all(refillCalls.map((c) => call(extra[c.passage], c.n)))
      more.forEach((list, i) => take(list, extra[refillCalls[i].passage]))
      if (out.length === before) break
    }
    return out.slice(0, target).map((s) => {
      let q: Candidate = { ...s, pertanyaan: cleanQuestion(s.pertanyaan) }
      if (q.skenario) q = { ...q, skenario: cleanQuestion(q.skenario) }
      return isMultiTipe(g.tipe) ? ensurePickTwo(q) : q
    })
  }

  /** One round: generate for every short group, verify, keep what passes. */
  async function runRound(short: Group[], roundIndex: number): Promise<Map<Group, number>> {
    const mode: GenerationMode = roundIndex === 0 ? "strict" : "variation"
    emit("generating")
    const generated = await Promise.all(
      short.map(async (g) => {
        const poolSize = queue.get(g.topic.topic)?.length ?? 0
        const spare =
          args.verify && poolSize >= 2
            ? roundIndex === 0 && g.n >= 2
              ? Math.min(g.n <= 2 ? 1 : g.n <= 6 ? 2 : 3, poolSize - 1)
              : roundIndex === 1 && g.n >= 1
                ? Math.min(2, poolSize - 1)
                : 0
            : 0
        return { g, list: await generateGroup(g, spare, mode) }
      }),
    )
    const candidates: Array<{ g: Group; s: Candidate }> = []
    for (const { g, list } of generated) {
      for (const s of list) {
        if (!checkNotMetaQuestion(s)) {
          reject(s, "meta_question", "question asks about textbook metadata, learning outcomes, or classroom activity instruction")
          continue
        }
        if (!checkForeignLanguageRelevance(s, args.mapel)) {
          reject(s, "meta_question", `question does not test target language for ${args.mapel}`)
          continue
        }
        if (!checkNotGiveaway(s)) {
          reject(s, "meta_question", "question stem leaks the answer key verbatim (tautology)")
          continue
        }
        if (!args.verify) {
          candidates.push({ g, s })
          continue
        }
        if (!checkFormat(s)) {
          reject(s, "format", "question text holds JSON fragments")
          continue
        }
        // In Round 2+ grounded-variation fallback, applied examples/numbers are
        // legitimately absent verbatim from the passage; conceptual AI checker
        // still verifies the answer key.
        if (mode === "strict") {
          const key = checkKeySupported(s, s.passage.text)
          if (!key.ok) {
            reject(s, "key_unsupported", `${Math.round(key.lowest * 100)}% of the key's words are in the passage`)
            continue
          }
        }
        if (!checkTwinKeys(s)) {
          reject(s, "twin_keys", "the two keys differ only by a charge sign")
          continue
        }
        const amb = checkAmbiguous(s, s.passage.text)
        if (!amb.ok) {
          reject(s, "ambiguous", `another option is also true: ${amb.option}`)
          continue
        }
        candidates.push({ g, s })
      }
    }

    const checkBatch = args.verify ? deps.checkBatch ?? null : null
    const check = args.verify ? deps.check : null
    if (checkBatch || check) emit("checking")
    let verdicts: Array<{ ok: boolean; answer: string[] | null }>
    if (checkBatch) {
      // Group candidates by passage (up to MAX_PER_CALL per batch) so 3 questions
      // from the same passage are verified in 1 LLM call instead of 3.
      const byPassage = new Map<Passage, number[]>()
      candidates.forEach(({ s }, idx) => {
        const list = byPassage.get(s.passage) ?? []
        list.push(idx)
        byPassage.set(s.passage, list)
      })
      const batches: Array<{ passage: Passage; indices: number[] }> = []
      for (const [passage, indices] of byPassage.entries()) {
        for (let i = 0; i < indices.length; i += MAX_PER_CALL) {
          batches.push({ passage, indices: indices.slice(i, i + MAX_PER_CALL) })
        }
      }
      verdicts = new Array(candidates.length)
      const batchResults = await Promise.all(
        batches.map((b) => checkBatch(b.indices.map((idx) => candidates[idx].s), b.passage.text, mode)),
      )
      batches.forEach((b, bi) => {
        b.indices.forEach((idx, j) => {
          verdicts[idx] = batchResults[bi]?.[j] ?? { ok: true, answer: null }
        })
      })
      checksRun += batches.length
    } else if (check) {
      verdicts = await Promise.all(candidates.map(({ s }) => check(s, s.passage.text, mode)))
      checksRun += candidates.length
    } else {
      verdicts = candidates.map(() => ({ ok: true, answer: null as string[] | null }))
    }

    const got = new Map<Group, number>()
    candidates.forEach(({ g, s }, i) => {
      // Stop once this group has already met its exact slot count (Round-1 spare buffer).
      if ((got.get(g) ?? 0) >= g.n) return
      const v = verdicts[i]
      if (!v.ok) {
        const key = [...s.kunci].sort().join(", ")
        reject(s, "ai_checker", v.answer?.length
          ? `checker answered ${v.answer.join(", ")}, key ${key}`
          : `checker found no correct option in the passage (key ${key})`)
        return
      }
      if (accepted.some((x) => isDuplicate(x, s))) {
        reject(s, "duplicate", "same question as one already in the set")
        return
      }
      const shown = varyNames(shuffleOptions(s, rng), usedNames, rng)
      accepted.push({ ...shown, tipe: g.tipe, topic: g.topic.topic, passage: s.passage })
      // Credit the passage so a later refill for this group avoids it first.
      g.used.set(s.passage, (g.used.get(s.passage) ?? 0) + 1)
      got.set(g, (got.get(g) ?? 0) + 1)
      emit(stage ?? "generating")
    })
    return got
  }

  const want: Group[] = groups.map((g) => ({ topic: g.topic, tipe: g.tipe, n: g.n, used: new Map<Passage, number>() }))
  const have = new Map<Group, number>()
  const exhausted = new Set<Group>()
  // Each round asks only for what is still missing; `origin` credits a round's
  // short group back to the group it came from. The spread keeps a regen
  // group on its origin's `used` map, so it avoids passages that already
  // produced accepted questions for this group.
  const startedAt = Date.now()
  let short: Array<{ group: Group; origin: Group }> = want.map((g) => ({ group: g, origin: g }))
  for (let round = 0; round < MAX_ROUNDS && short.length && !args.signal?.aborted; round++) {
    if (
      round > 0 &&
      args.maxElapsedMs !== undefined &&
      accepted.length >= Math.min(3, args.count) &&
      Date.now() - startedAt >= args.maxElapsedMs
    ) {
      break
    }
    const roundTimeoutsBefore = adapterTimeouts
    const roundErrorsBefore = adapterErrors
    const got = await runRound(short.map((s) => s.group), round)
    const roundHadInfraFailure = adapterTimeouts > roundTimeoutsBefore || adapterErrors > roundErrorsBefore
    for (const { group, origin } of short) {
      const added = got.get(group) ?? 0
      have.set(origin, (have.get(origin) ?? 0) + added)
      const totalPassages = queue.get(origin.topic.topic)?.length ?? 0
      // Zero new accepted questions after trying every passage (or in variation mode)
      // means another round will only produce duplicates or rejections — unless
      // Round 0 failed only due to transient timeouts/errors.
      if (added === 0 && (round >= 1 || (!roundHadInfraFailure && origin.used.size >= totalPassages))) {
        exhausted.add(origin)
      }
    }
    short = want
      .filter((g) => !exhausted.has(g))
      .map((g) => ({ g, n: g.n - (have.get(g) ?? 0) }))
      .filter(({ n }) => n > 0)
      .map(({ g, n }) => ({ group: { ...g, n }, origin: g }))
  }

  return {
    questions: shuffle(accepted, rng).slice(0, args.count),
    adapterCalls,
    adapterTimeouts,
    adapterErrors,
    checksRun,
    rejected,
    rejectedExamples,
    aborted: args.signal?.aborted ?? false,
  }
}
