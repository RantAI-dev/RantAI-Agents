/**
 * The /v1/search request contract for the two additive rantai-kb 1.0.2
 * options this app sends:
 *
 *  - `maxPerDocument` from KB_REMOTE_MAX_PER_DOCUMENT: sent only when the
 *    variable holds an integer in rantai-kb's accepted 1..50 (anything else
 *    is a 400 on the server, so it is not sent); unset = today's body;
 *  - a chapter scope (`documentIds` + `section` | `pageRange`), and the
 *    rule that a scoped search NEVER falls back to the old engine, which
 *    cannot narrow to a chapter.
 *
 * fetch and the old engine are mocked. Runs under vitest and `bun test`.
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

interface OldEngineMock {
  (query: string, options?: Record<string, unknown>): Promise<unknown>
  mock: { calls: unknown[][] }
}
let oldEngine: OldEngineMock | null = null

// Only the old engine's entry point is replaced. bun's vi.mock registry is
// process-global and this file may run before the chat tests, which assert on
// the REAL prompt formatters — so every other export is the genuine one,
// loaded through a query-busted specifier this mock does not cover.
vi.mock("@/lib/rag", async () => {
  // A variable specifier: tsc cannot resolve the "?real" query form.
  const realSpecifier: string = "../../src/lib/rag/index.ts?real=chapter-search"
  const real = (await import(/* @vite-ignore */ realSpecifier)) as Record<string, unknown>
  return {
    ...real,
    smartHybridRetrieve: vi.fn((query: string, options?: Record<string, unknown>) => {
      if (!oldEngine) throw new Error("old engine mock not initialised")
      return oldEngine(query, options)
    }),
  }
})

import { remoteHybridRetrieve, remoteMaxPerDocument, searchBody } from "@/lib/kb-client/remote-hybrid"
import { retrieveForGroups } from "@/features/agent-api/kb-retrieval"
import { ChapterScopeUnavailableError } from "@/features/agent-api/chapter-scope-error"
import { __resetRemoteRouteCacheForTests } from "@/lib/kb-client/routing"

const dir = mkdtempSync(join(existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir(), "kb-chapter-search-"))
const ROUTES_FILE = join(dir, "routes.json")
writeFileSync(ROUTES_FILE, JSON.stringify({ version: 1, routes: { g_ipa7: { remoteKbId: "kb-ipa7", enabled: true } } }))

const SEARCH_RESPONSE = {
  context: "[1] IPA Kelas 7\n\nZat terdiri dari partikel.",
  chunks: [
    { id: "c1", content: "Zat terdiri dari partikel.", documentId: "kbdoc-ipa7", documentTitle: "IPA Kelas 7", page: 31, similarity: 0.8 },
  ],
  sources: [{ documentId: "kbdoc-ipa7", documentTitle: "IPA Kelas 7", page: 31 }],
}

const ENV_KEYS = ["KB_REMOTE_URL", "KB_REMOTE_API_KEY", "KB_REMOTE_ROUTES_FILE", "KB_REMOTE_MAX_PER_DOCUMENT"] as const
const savedEnv: Record<string, string | undefined> = {}
let realFetch: typeof fetch
let fetchMock: ReturnType<typeof vi.fn>

function installFetch(status = 200): void {
  fetchMock = vi.fn(async () =>
    status === 200 ? new Response(JSON.stringify(SEARCH_RESPONSE), { status: 200 }) : new Response("boom", { status }),
  )
  globalThis.fetch = fetchMock as unknown as typeof fetch
}
const sentBody = (i = 0): Record<string, unknown> =>
  JSON.parse(String((fetchMock.mock.calls[i] as [string, RequestInit])[1].body)) as Record<string, unknown>

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k]
  process.env.KB_REMOTE_URL = "http://kb.test"
  process.env.KB_REMOTE_API_KEY = "kb-test-key"
  process.env.KB_REMOTE_ROUTES_FILE = ROUTES_FILE
  delete process.env.KB_REMOTE_MAX_PER_DOCUMENT
  realFetch = globalThis.fetch
  installFetch()
  oldEngine = vi.fn(async () => ({ context: "lokal", sources: [], results: [], stats: {} })) as unknown as OldEngineMock
  __resetRemoteRouteCacheForTests()
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  globalThis.fetch = realFetch
  __resetRemoteRouteCacheForTests()
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

// ── maxPerDocument ───────────────────────────────────────────────────────────

describe("KB_REMOTE_MAX_PER_DOCUMENT", () => {
  it("is not sent when unset (today's body, byte for byte)", () => {
    expect(searchBody("q", { remoteKbIds: ["kb-1"] }, {})).toEqual({ query: "q", knowledgeBaseIds: ["kb-1"] })
  })

  it("is sent as maxPerDocument when set to an integer in 1..50", () => {
    expect(searchBody("q", { remoteKbIds: ["kb-1"], maxChunks: 8 }, { KB_REMOTE_MAX_PER_DOCUMENT: "3" })).toEqual({
      query: "q",
      knowledgeBaseIds: ["kb-1"],
      maxChunks: 8,
      maxPerDocument: 3,
    })
    expect(remoteMaxPerDocument({ KB_REMOTE_MAX_PER_DOCUMENT: " 50 " })).toBe(50)
  })

  it("is not sent for values rantai-kb would reject or that are not integers", () => {
    for (const v of ["", " ", "0", "51", "-2", "2.5", "abc"]) {
      expect(remoteMaxPerDocument({ KB_REMOTE_MAX_PER_DOCUMENT: v })).toBeNull()
      expect(searchBody("q", { remoteKbIds: ["kb-1"] }, { KB_REMOTE_MAX_PER_DOCUMENT: v })).not.toHaveProperty("maxPerDocument")
    }
  })

  it("reaches the wire on a real search, and only when set", async () => {
    await remoteHybridRetrieve("apa itu zat", { remoteKbIds: ["kb-ipa7"] })
    expect(sentBody(0)).not.toHaveProperty("maxPerDocument")

    process.env.KB_REMOTE_MAX_PER_DOCUMENT = "2"
    await remoteHybridRetrieve("apa itu zat", { remoteKbIds: ["kb-ipa7"] })
    expect(sentBody(1)).toMatchObject({ maxPerDocument: 2 })
  })

  it("is not sent on a single-document (chapter) search, where it would only cut the answer", () => {
    const body = searchBody(
      "q",
      { remoteKbIds: ["kb-1"], scope: { documentIds: ["kbdoc"], section: "s3" } },
      { KB_REMOTE_MAX_PER_DOCUMENT: "3" },
    )
    expect(body).not.toHaveProperty("maxPerDocument")
  })
})

// ── chapter scope on the wire ────────────────────────────────────────────────

describe("chapter scope in the search body", () => {
  it("sends documentIds + section", () => {
    expect(searchBody("q", { remoteKbIds: ["kb-1"], scope: { documentIds: ["kbdoc"], section: "s5" } }, {})).toEqual({
      query: "q",
      knowledgeBaseIds: ["kb-1"],
      documentIds: ["kbdoc"],
      section: "s5",
    })
  })

  it("sends documentIds + pageRange, never both forms at once", () => {
    const body = searchBody(
      "q",
      { remoteKbIds: ["kb-1"], scope: { documentIds: ["kbdoc"], section: "s5", pageRange: { start: 8, end: 29 } } },
      {},
    )
    expect(body.section).toBe("s5")
    expect(body).not.toHaveProperty("pageRange")
    expect(
      searchBody("q", { remoteKbIds: ["kb-1"], scope: { documentIds: ["kbdoc"], pageRange: { start: 8, end: 29 } } }, {}),
    ).toMatchObject({ documentIds: ["kbdoc"], pageRange: { start: 8, end: 29 } })
  })
})

describe("retrieveForGroups with a chapter scope", () => {
  const scope = { documentIds: ["kbdoc-ipa7"] as [string], pageRange: { start: 30, end: 49 } }

  it("searches rantai-kb inside the chapter (positive control)", async () => {
    const { result } = await retrieveForGroups("apa itu zat", { groupIds: ["g_ipa7"], organizationId: "org-1", scope })
    expect(sentBody(0)).toEqual({
      query: "apa itu zat",
      knowledgeBaseIds: ["kb-ipa7"],
      documentIds: ["kbdoc-ipa7"],
      pageRange: { start: 30, end: 49 },
    })
    expect(result.results).toHaveLength(1)
    expect(oldEngine!.mock.calls.length).toBe(0)
  })

  it("does not fall back to the old engine when the remote fails — it throws", async () => {
    installFetch(500)
    await expect(
      retrieveForGroups("apa itu zat", { groupIds: ["g_ipa7"], organizationId: "org-1", scope }),
    ).rejects.toBeInstanceOf(ChapterScopeUnavailableError)
    expect(oldEngine!.mock.calls.length).toBe(0)
  })

  it("still falls back without a scope (today's behaviour, control)", async () => {
    installFetch(500)
    const { result } = await retrieveForGroups("apa itu zat", { groupIds: ["g_ipa7"], organizationId: "org-1" })
    expect(result.context).toBe("lokal")
    expect(oldEngine!.mock.calls.length).toBe(1)
  })

  it("refuses a scope on an unrouted group instead of searching unscoped", async () => {
    await expect(
      retrieveForGroups("apa itu zat", { groupIds: ["g_mtk7"], organizationId: "org-1", scope }),
    ).rejects.toBeInstanceOf(ChapterScopeUnavailableError)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(oldEngine!.mock.calls.length).toBe(0)
  })
})
