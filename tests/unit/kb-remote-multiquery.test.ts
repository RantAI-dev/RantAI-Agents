/**
 * Unit tests for multi-query retrieval on the rantai-kb remote path
 * (English-language knowledge bases, AGENT_API_MULTIQUERY, default OFF).
 *
 * A question in Indonesian cannot embed-match an English textbook (the
 * Bahasa Inggris mapel). When a route declares "queryLanguage": "en" and
 * the flag is on, retrieval translates the question with one short
 * base-model call and searches BOTH languages in parallel, merging by
 * chunk id with the max rerankScore.
 *
 * What must hold:
 *  - flag off, or a route without queryLanguage: exactly one /v1/search
 *    with the original question, no translation call, no log line —
 *    today's behaviour unchanged;
 *  - flag on + en: two searches, merged by max score, re-sorted, cut to
 *    the requested count, context/sources rebuilt in merged order so
 *    [n] labels stay 1:1 with the cards, grounding on the merged scores;
 *  - a failed, timed-out or empty translation, or a failed translated arm:
 *    the original search alone answers;
 *  - the multiquery log line carries the decision, never the question.
 *
 * fetch, the "ai" SDK and the provider are mocked; no network. The
 * kb-remote files that run after this one get the real `ai` binding only
 * through paths that never call generateText (their routes carry no
 * queryLanguage and the flag is off), the same registry-leak arrangement
 * agent-api-uat-chat.test.ts explains.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// ── module mocks ─────────────────────────────────────────────────────────────
// Factories only create deferred wrappers (the vi.fn()s are dereferenced at
// call time), so vi.mock's hoisting above these consts is safe.

const generateTextMock = vi.fn()
vi.mock("ai", () => ({
  // Only the multiquery translation calls generateText on this path.
  generateText: (...a: unknown[]) => generateTextMock(...a),
  // Bound by later-loaded modules under bun's shared registry; never called
  // by these tests.
  streamText: vi.fn(),
  convertToModelMessages: vi.fn(),
  stepCountIs: vi.fn(),
}))

vi.mock("@/lib/llm/provider", () => ({
  getChatProvider: () => (id: string) => ({ mockProvider: true, id }),
  resolveModelId: (id: string) => id,
}))

import { retrieveForGroups } from "@/features/agent-api/kb-retrieval"
import { multiqueryEnabled, multiqueryTimeoutMs, translateQueryToEnglish } from "@/features/agent-api/query-rewrite"
import { resolveRemoteRoute, __resetRemoteRouteCacheForTests } from "@/lib/kb-client/routing"
import { groundingOf } from "@/features/agent-api/grounding"

// ── fixtures ────────────────────────────────────────────────────────────────

/** One rantai-kb chunk (only the fields the mapping reads). */
function chunkDto(id: string, over: { documentTitle?: string; section?: string; content?: string; page?: number; similarity?: number; rerankScore?: number } = {}) {
  return {
    id,
    content: over.content ?? `content of ${id}`,
    documentId: "rdoc-1",
    documentTitle: over.documentTitle ?? "English Book Kelas VII",
    section: over.section ?? "Chapter 4",
    page: over.page ?? 57,
    chunkType: "text",
    assetKey: null,
    contextualPrefix: null,
    similarity: over.similarity ?? 0.3,
    ...(over.rerankScore === undefined ? {} : { retrieval: { arms: ["dense"], rerankScore: over.rerankScore } }),
  }
}

function sourceDto(section: string, page: number) {
  return { documentId: "rdoc-1", documentTitle: "English Book Kelas VII", section, page, chunkType: "text", assetKey: null }
}

/** The original (Indonesian) question's answer: three chunks of its own. */
const ORIGINAL_RESPONSE = {
  context:
    "[1] English Book Kelas VII — Chapter 4\n\nTemperature is the degree of hotness.\n\n---\n\n" +
    "[2] English Book Kelas VII — Chapter 5\n\nMatter changes state.\n\n---\n\n" +
    "[3] English Book Kelas VII — Chapter 6\n\nThe solar system.",
  chunks: [
    chunkDto("ch-1", { content: "Temperature is the degree of hotness.", section: "Chapter 4", page: 57, rerankScore: 0.3 }),
    chunkDto("ch-2", { content: "Matter changes state.", section: "Chapter 5", page: 79, rerankScore: 0.28 }),
    chunkDto("ch-4", { content: "The solar system.", section: "Chapter 6", page: 120, rerankScore: 0.1 }),
  ],
  sources: [sourceDto("Chapter 4", 57), sourceDto("Chapter 5", 79), sourceDto("Chapter 6", 120)],
  stats: { totalTimeMs: 10, vectorResults: 3, totalResults: 3 },
}

/** The translated question's answer: ch-1 again but far stronger, plus a
 *  chunk the Indonesian question never surfaced. */
const ENGLISH_RESPONSE = {
  context: "[1] English Book Kelas VII — Chapter 4\n\nTemperature is the degree of hotness.\n\n---\n\n[2] English Book Kelas VII — Chapter 4\n\nA thermometer measures temperature.",
  chunks: [
    chunkDto("ch-1", { content: "Temperature is the degree of hotness.", section: "Chapter 4", page: 57, rerankScore: 0.92 }),
    chunkDto("ch-3", { content: "A thermometer measures temperature.", section: "Chapter 4", page: 58, rerankScore: 0.75 }),
  ],
  sources: [sourceDto("Chapter 4", 57)],
  stats: { totalTimeMs: 12, vectorResults: 2, totalResults: 2 },
}

/** What the merged answer must look like: ch-1 keeps the max rerankScore,
 *  everything re-sorted by it. */
const MERGED_CONTEXT =
  "[1] English Book Kelas VII — Chapter 4\n\nTemperature is the degree of hotness.\n\n---\n\n" +
  "[1] English Book Kelas VII — Chapter 4\n\nA thermometer measures temperature.\n\n---\n\n" +
  "[2] English Book Kelas VII — Chapter 5\n\nMatter changes state."

const QUESTION = "apa itu suhu dan perubahannya?"
const TRANSLATION = "What is temperature and its changes?"

// ── environment plumbing ────────────────────────────────────────────────────

const ENV_KEYS = [
  "KB_REMOTE_URL",
  "KB_REMOTE_API_KEY",
  "KB_REMOTE_ROUTES_FILE",
  "AGENT_API_MULTIQUERY",
  "AGENT_API_MULTIQUERY_TIMEOUT_MS",
] as const
const savedEnv: Record<string, string | undefined> = {}
let realFetch: typeof fetch
let logSpy: ReturnType<typeof vi.spyOn>
let routesDir: string | null = null

/** Write a routes file and point KB_REMOTE_ROUTES_FILE at it. */
let routesFileSeq = 0
function writeRoutesFile(routes: Record<string, unknown>): string {
  routesDir ??= mkdtempSync(join(existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir(), "multiquery-routes-"))
  const file = join(routesDir, `routes-${++routesFileSeq}.json`)
  writeFileSync(file, JSON.stringify({ version: 1, routes }))
  process.env.KB_REMOTE_ROUTES_FILE = file
  __resetRemoteRouteCacheForTests({ statIntervalMs: 0 })
  return file
}

/** A fetch stand-in that answers /v1/search by the query in the body. */
function searchByQuery(map: Record<string, unknown>): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (_input: string | RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string }
    const response = map[body.query]
    if (!response) throw new Error(`unexpected query: ${body.query}`)
    return new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } })
  })
  globalThis.fetch = fn as unknown as typeof fetch
  return fn
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key]
  process.env.KB_REMOTE_URL = "http://kb.test"
  process.env.KB_REMOTE_API_KEY = "kb-test-key"
  delete process.env.KB_REMOTE_ROUTES_FILE
  delete process.env.AGENT_API_MULTIQUERY
  delete process.env.AGENT_API_MULTIQUERY_TIMEOUT_MS

  realFetch = globalThis.fetch
  generateTextMock.mockReset()
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {})
  __resetRemoteRouteCacheForTests({ statIntervalMs: 0 })
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  globalThis.fetch = realFetch
  logSpy.mockRestore()
  __resetRemoteRouteCacheForTests()
  if (routesDir) {
    rmSync(routesDir, { recursive: true, force: true })
    routesDir = null
  }
})

/** The multiquery log line, or null when none was emitted. */
function multiqueryLog(): string | null {
  const calls = (logSpy.mock.calls as unknown as Array<[string]>).map((c) => String(c[0]))
  return calls.find((line) => line.includes("multiquery:")) ?? null
}

// ── env knobs ────────────────────────────────────────────────────────────────

describe("env knobs", () => {
  it("multiquery is off unless AGENT_API_MULTIQUERY is exactly on", () => {
    expect(multiqueryEnabled({})).toBe(false)
    expect(multiqueryEnabled({ AGENT_API_MULTIQUERY: "off" })).toBe(false)
    expect(multiqueryEnabled({ AGENT_API_MULTIQUERY: " ON " })).toBe(true)
    expect(multiqueryEnabled({ AGENT_API_MULTIQUERY: "on" })).toBe(true)
  })

  it("timeout defaults to 4 s and reads AGENT_API_MULTIQUERY_TIMEOUT_MS", () => {
    expect(multiqueryTimeoutMs({})).toBe(4000)
    expect(multiqueryTimeoutMs({ AGENT_API_MULTIQUERY_TIMEOUT_MS: "1500" })).toBe(1500)
    expect(multiqueryTimeoutMs({ AGENT_API_MULTIQUERY_TIMEOUT_MS: "no" })).toBe(4000)
  })
})

// ── the route table field ───────────────────────────────────────────────────

describe("the route table's queryLanguage", () => {
  it("resolves onto the route when a route sets it, and is absent otherwise", () => {
    writeRoutesFile({ g1: { remoteKbId: "kb1", enabled: true, queryLanguage: "en" } })
    expect(resolveRemoteRoute(["g1"])?.queryLanguage).toBe("en")

    writeRoutesFile({ g1: { remoteKbId: "kb1", enabled: true } })
    expect(resolveRemoteRoute(["g1"])?.queryLanguage).toBeUndefined()
  })

  it("a value other than en is ignored, not a bad file", () => {
    writeRoutesFile({ g1: { remoteKbId: "kb1", enabled: true, queryLanguage: "id" } })
    expect(resolveRemoteRoute(["g1"])?.remoteKbIds).toEqual(["kb1"])
    expect(resolveRemoteRoute(["g1"])?.queryLanguage).toBeUndefined()
  })

  it("a mixed request inherits the language when any of its routes sets it", () => {
    writeRoutesFile({
      g1: { remoteKbId: "kb1", enabled: true, queryLanguage: "en" },
      g2: { remoteKbId: "kb2", enabled: true },
    })
    expect(resolveRemoteRoute(["g1", "g2"])).toEqual({ remoteKbIds: ["kb1", "kb2"], queryLanguage: "en" })
  })
})

// ── unchanged behaviour ──────────────────────────────────────────────────────

describe("multiquery off — behaviour unchanged", () => {
  it("flag unset + en route: one search, the original question, no translation call", async () => {
    writeRoutesFile({ g1: { remoteKbId: "kb1", enabled: true, queryLanguage: "en" } })
    const fetchFn = searchByQuery({ [QUESTION]: ORIGINAL_RESPONSE })

    const { result, groundedMinScore } = await retrieveForGroups(QUESTION, { groupIds: ["g1"] })

    expect(fetchFn.mock.calls.length).toBe(1)
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit]
    expect(String(url)).toBe("http://kb.test/v1/search")
    expect(JSON.parse(String(init.body))).toEqual({ query: QUESTION, knowledgeBaseIds: ["kb1"] })
    expect(generateTextMock).not.toHaveBeenCalled()
    // The server's context passes through verbatim, not rebuilt.
    expect(result.context).toBe(ORIGINAL_RESPONSE.context)
    expect(groundedMinScore).toBe(0.5) // the default rerank threshold
    expect(multiqueryLog()).toBeNull()
  })

  it("flag on + route without queryLanguage: one search, no translation call", async () => {
    process.env.AGENT_API_MULTIQUERY = "on"
    writeRoutesFile({ g1: { remoteKbId: "kb1", enabled: true } })
    const fetchFn = searchByQuery({ [QUESTION]: ORIGINAL_RESPONSE })

    const { result } = await retrieveForGroups(QUESTION, { groupIds: ["g1"] })

    expect(fetchFn.mock.calls.length).toBe(1)
    expect(generateTextMock).not.toHaveBeenCalled()
    expect(result.context).toBe(ORIGINAL_RESPONSE.context)
    expect(multiqueryLog()).toBeNull()
  })
})

// ── the feature ─────────────────────────────────────────────────────────────

describe("multiquery on + en route", () => {
  beforeEach(() => {
    process.env.AGENT_API_MULTIQUERY = "on"
    writeRoutesFile({ g1: { remoteKbId: "kb1", enabled: true, queryLanguage: "en" } })
  })

  it("translates once, searches both questions in parallel, merges by max rerankScore", async () => {
    generateTextMock.mockResolvedValue({ text: TRANSLATION })
    const fetchFn = searchByQuery({ [QUESTION]: ORIGINAL_RESPONSE, [TRANSLATION]: ENGLISH_RESPONSE })

    const { result, groundedMinScore } = await retrieveForGroups(QUESTION, { groupIds: ["g1"] })

    // One short translation call, in the query-rewrite style.
    expect(generateTextMock.mock.calls.length).toBe(1)
    const call = generateTextMock.mock.calls[0][0] as Record<string, unknown>
    expect(call.maxRetries).toBe(0)
    expect(call.maxOutputTokens).toBe(48)
    expect((call.model as { id: string }).id).toBe("base")
    expect(call.prompt).toContain("Translate the question to English")
    expect(call.prompt).toContain(QUESTION)

    // Both searches ran, with their own question and the same KB ids.
    expect(fetchFn.mock.calls.length).toBe(2)
    const bodies = fetchFn.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)))
    expect(bodies).toEqual([
      { query: QUESTION, knowledgeBaseIds: ["kb1"] },
      { query: TRANSLATION, knowledgeBaseIds: ["kb1"] },
    ])

    // Merged: ch-1 once with the MAX rerankScore, re-sorted desc. The cut
    // to the count a single search returned (3) drops the weakest chunk,
    // ch-4, which the translation's chunk set already replaced.
    expect(result.results.map((r) => r.chunkId)).toEqual(["ch-1", "ch-3", "ch-2"])
    expect(result.results[0].vectorScore).toBe(0.92)
    expect(result.results[1].vectorScore).toBe(0.75)
    expect(result.results[2].vectorScore).toBe(0.28)
    expect(result.results.length).toBe(3)

    // Grounding uses the merged scores, on the reranker's scale.
    expect(groundedMinScore).toBe(0.5)
    expect(groundingOf(result.results.map((r) => r.vectorScore), groundedMinScore)).toEqual({
      grounded: true,
      retrieval_score: 0.92,
    })

    // Context rebuilt in merged order, [n] labels 1:1 with the source cards
    // (ch-1 and ch-3 collapse onto one Chapter-4 card).
    expect(result.context).toBe(MERGED_CONTEXT)
    expect(result.sources.map((s) => s.section)).toEqual(["Chapter 4", "Chapter 5"])
    expect(result.sources[0].page).toBe(57)
    expect(result.sources.map((s) => s.kbOrigin)).toEqual(["remote", "remote"])

    // One log line, decision only — the question is never in it.
    expect(multiqueryLog()).toMatch(/^\[kb-route\] multiquery: ms=\d+ used=both reason=ok$/)
    expect((multiqueryLog() ?? "")).not.toContain(QUESTION)
  })

  it("cuts the merged list to the requested count", async () => {
    generateTextMock.mockResolvedValue({ text: TRANSLATION })
    searchByQuery({ [QUESTION]: ORIGINAL_RESPONSE, [TRANSLATION]: ENGLISH_RESPONSE })

    const { result } = await retrieveForGroups(QUESTION, { groupIds: ["g1"], maxResults: 2 })

    expect(result.results.map((r) => r.chunkId)).toEqual(["ch-1", "ch-3"])
    // The cut leaves the context and the cards consistent.
    expect(result.sources.map((s) => s.section)).toEqual(["Chapter 4"])
    expect(result.context).toBe(
      "[1] English Book Kelas VII — Chapter 4\n\nTemperature is the degree of hotness.\n\n---\n\n" +
        "[1] English Book Kelas VII — Chapter 4\n\nA thermometer measures temperature.",
    )
  })

  it("a failed translation falls back to the original search alone", async () => {
    generateTextMock.mockRejectedValue(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }))
    const fetchFn = searchByQuery({ [QUESTION]: ORIGINAL_RESPONSE })

    const { result } = await retrieveForGroups(QUESTION, { groupIds: ["g1"] })

    expect(fetchFn.mock.calls.length).toBe(1)
    expect(JSON.parse(String((fetchFn.mock.calls[0][1] as RequestInit).body))).toEqual({
      query: QUESTION,
      knowledgeBaseIds: ["kb1"],
    })
    expect(result.context).toBe(ORIGINAL_RESPONSE.context)
    expect(result.results.map((r) => r.chunkId)).toEqual(["ch-1", "ch-2", "ch-4"])
    expect(multiqueryLog()).toMatch(/^\[kb-route\] multiquery: ms=\d+ used=original reason=translation-timeout$/)
  })

  it("an empty translation falls back to the original search alone", async () => {
    generateTextMock.mockResolvedValue({ text: "   " })
    const fetchFn = searchByQuery({ [QUESTION]: ORIGINAL_RESPONSE })

    const { result } = await retrieveForGroups(QUESTION, { groupIds: ["g1"] })

    expect(fetchFn.mock.calls.length).toBe(1)
    expect(result.context).toBe(ORIGINAL_RESPONSE.context)
    expect(multiqueryLog()).toMatch(/^\[kb-route\] multiquery: ms=\d+ used=original reason=translation-empty$/)  })

  it("a translated arm that fails mid-flight answers with the original search alone", async () => {
    generateTextMock.mockResolvedValue({ text: TRANSLATION })
    let calls = 0
    const fn = vi.fn(async (_input: string | RequestInfo | URL, init?: RequestInit) => {
      calls++
      const body = JSON.parse(String(init?.body)) as { query: string }
      if (body.query === QUESTION) return new Response(JSON.stringify(ORIGINAL_RESPONSE), { status: 200 })
      return new Response("boom", { status: 500 })
    })
    globalThis.fetch = fn as unknown as typeof fetch

    const { result } = await retrieveForGroups(QUESTION, { groupIds: ["g1"] })

    expect(calls).toBe(2) // both arms were attempted
    // The original answer, verbatim single-search mapping.
    expect(result.context).toBe(ORIGINAL_RESPONSE.context)
    expect(result.results.map((r) => r.chunkId)).toEqual(["ch-1", "ch-2", "ch-4"])
    expect(result.results[0].vectorScore).toBe(0.3)
    expect(multiqueryLog()).toMatch(/^\[kb-route\] multiquery: ms=\d+ used=original reason=english-search-failed$/)
  })
})

// ── the translation call in isolation ────────────────────────────────────────

describe("translateQueryToEnglish", () => {
  it("returns the cleaned first line on success", async () => {
    generateTextMock.mockResolvedValue({ text: '"What is temperature and its changes?"\n' })
    const r = await translateQueryToEnglish(QUESTION)
    expect(r.text).toBe("What is temperature and its changes?")
    expect(r.reason).toBe("ok")
  })

  it("a reply that is not a short question is unusable, never a failure", async () => {
    generateTextMock.mockResolvedValue({ text: "Temperature is the degree of hotness. " + "x".repeat(300) })
    const r = await translateQueryToEnglish(QUESTION)
    expect(r.text).toBeNull()
    expect(r.reason).toBe("overlong")
  })
})
