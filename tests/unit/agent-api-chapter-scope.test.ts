/**
 * Unit tests for the optional `chapter` request field (chapter-scope.ts):
 * resolving a chapter id from GET /api/v1/mapel/chapters to one rantai-kb
 * document + section or page range.
 *
 * The property that matters most is TENANCY: a chapter of a book outside
 * the request's resolved groups (another grade's, another tenant's) must be
 * refused before anything is searched — and refused exactly like an id that
 * never existed, so the field cannot probe. Every denial is paired with the
 * owner's positive control, so a 400 cannot be mistaken for a resolver that
 * is simply broken.
 *
 * The prisma mock is WHERE-AWARE (it applies the `id` + `groups.some`
 * filter the resolver sends): a naive mock returning the document would
 * pass the denial test against a resolver that dropped the group filter.
 * Routing, the KB client and the precomputed chapters file are the real
 * modules; only fetch and prisma are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// ── module mocks ─────────────────────────────────────────────────────────────

/** Documents and the groups they are linked to. */
const DOCS = [
  { id: "d_ipa7", title: "IPA Kelas 7", groupIds: ["g_ipa7"] },
  { id: "d_mtk7", title: "Matematika Kelas 7", groupIds: ["g_mtk7"] },
  { id: "d_ipa8", title: "IPA Kelas 8", groupIds: ["g_ipa8"] },
]
/** Group tree: the grade-7 parent with its subject children. */
const GROUPS = [
  { id: "g_smp7", parentId: null },
  { id: "g_ipa7", parentId: "g_smp7" },
  { id: "g_mtk7", parentId: "g_smp7" },
  { id: "g_ipa8", parentId: null },
]

interface FindFirstArgs {
  where: { id: string; deletedAt: null; groups: { some: { groupId: { in: string[] } } } }
  select: { groups: { where?: { groupId: { in: string[] } } } }
}
const documentFindFirst = vi.fn(async (args: FindFirstArgs) => {
  const allowed = args.where.groups?.some?.groupId?.in
  const doc = DOCS.find(
    (d) => d.id === args.where.id && (allowed === undefined || d.groupIds.some((g) => allowed.includes(g))),
  )
  if (!doc) return null
  // Tolerates a select without the link filter, so a resolver that drops it
  // fails on its assertions, not on this mock.
  const linkFilter = args.select.groups.where?.groupId.in
  return {
    id: doc.id,
    title: doc.title,
    s3Key: null,
    fileType: "pdf",
    updatedAt: new Date("2026-11-01T00:00:00Z"),
    groups: doc.groupIds.filter((g) => !linkFilter || linkFilter.includes(g)).map((groupId) => ({ groupId })),
  }
})
const groupFindMany = vi.fn(async (args: { where: { parentId: { in: string[] } } }) =>
  GROUPS.filter((g) => g.parentId !== null && args.where.parentId.in.includes(g.parentId)).map((g) => ({ id: g.id })),
)

vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: { findFirst: (a: FindFirstArgs) => documentFindFirst(a) },
    knowledgeBaseGroup: { findMany: (a: { where: { parentId: { in: string[] } } }) => groupFindMany(a) },
  },
}))
// No S3 / PDF / chunk-store mocks: the precomputed chapters file covers every
// book here, so chaptersForDocument never reaches those sources.
//
// bun's vi.mock registry is process-global: a file that ran earlier may have
// stubbed the KB structure client. Re-register it as the REAL module (through
// a query-busted specifier) so these tests exercise the actual HTTP contract
// whatever ran before.
vi.mock("@/lib/kb-client/remote-structure", async () => {
  // A variable specifier: tsc cannot resolve the "?real" query form.
  const realSpecifier: string = "../../src/lib/kb-client/remote-structure.ts?real=chapter-scope"
  const real = (await import(/* @vite-ignore */ realSpecifier)) as Record<string, unknown>
  return { ...real }
})

import {
  matchingSection,
  parseChapterId,
  resolveChapterScope,
  __resetChapterScopeCacheForTests,
} from "@/features/agent-api/chapter-scope"
import { withChapterIds, __resetChaptersCacheForTests, type Chapter } from "@/features/agent-api/chapters"
import { __resetRemoteRouteCacheForTests } from "@/lib/kb-client/routing"
import { __resetBookChaptersCacheForTests } from "@/lib/kb-client/book-chapters"

// ── fixtures ─────────────────────────────────────────────────────────────────

const dir = mkdtempSync(join(existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir(), "chapter-scope-"))
const ROUTES_FILE = join(dir, "routes.json")
const CHAPTERS_FILE = join(dir, "chapters.json")
writeFileSync(
  ROUTES_FILE,
  JSON.stringify({
    version: 1,
    routes: {
      g_ipa7: { remoteKbId: "kb-ipa7", enabled: true },
      g_ipa8: { remoteKbId: "kb-ipa8", enabled: true },
      // g_mtk7 deliberately unrouted.
    },
  }),
)
writeFileSync(
  CHAPTERS_FILE,
  JSON.stringify({
    version: 1,
    books: {
      d_ipa7: {
        chapters: [
          { number: 1, title: "Hakikat Ilmu Sains", page: 8 },
          { number: 2, title: "Zat dan Perubahannya", page: 30 },
          { number: 3, title: "Suhu, Kalor, dan Pemuaian", page: 50 },
        ],
      },
      d_mtk7: { chapters: [{ number: 1, title: "Bilangan Bulat", page: 5 }] },
      d_ipa8: { chapters: [{ number: 1, title: "Gerak Benda", page: 10 }] },
    },
  }),
)

const KB_DOCS: Record<string, { id: string; kb: string }> = {
  d_ipa7: { id: "kbdoc-ipa7", kb: "kb-ipa7" },
  d_ipa8: { id: "kbdoc-ipa8", kb: "kb-ipa8" },
}
const STRUCTURE = {
  pages: Array.from({ length: 120 }, (_, i) => ({ number: i })),
  sections: [
    { id: "s5", title: "BAB 2 Zat dan Perubahannya", level: 1, pageStart: 30, pageEnd: 49, marker: "bab" },
    { id: "s6", title: "Wujud Zat", level: 2, pageStart: 31, pageEnd: 35, marker: "heading" },
  ],
}

let fetchMock: ReturnType<typeof vi.fn>
function installFetch(fail = false): void {
  fetchMock = vi.fn(async (input: string | URL | Request) => {
    if (fail) return new Response("upstream down", { status: 502 })
    const url = new URL(String(input))
    if (url.pathname === "/v1/documents") {
      const ref = url.searchParams.get("externalRef") ?? ""
      const kbs = url.searchParams.getAll("knowledgeBaseIds")
      const hit = KB_DOCS[ref]
      const documents = hit && kbs.includes(hit.kb) ? [{ id: hit.id, knowledgeBaseIds: [hit.kb] }] : []
      return new Response(JSON.stringify({ documents }), { status: 200 })
    }
    if (url.pathname.endsWith("/structure")) return new Response(JSON.stringify(STRUCTURE), { status: 200 })
    return new Response("not found", { status: 404 })
  })
  globalThis.fetch = fetchMock as unknown as typeof fetch
}

const ENV_KEYS = ["KB_REMOTE_URL", "KB_REMOTE_API_KEY", "KB_REMOTE_ROUTES_FILE", "KB_CHAPTERS_FILE"] as const
const savedEnv: Record<string, string | undefined> = {}
let realFetch: typeof fetch

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k]
  process.env.KB_REMOTE_URL = "http://kb.test"
  process.env.KB_REMOTE_API_KEY = "kb-test-key"
  process.env.KB_REMOTE_ROUTES_FILE = ROUTES_FILE
  process.env.KB_CHAPTERS_FILE = CHAPTERS_FILE
  realFetch = globalThis.fetch
  installFetch()
  documentFindFirst.mockClear()
  __resetRemoteRouteCacheForTests()
  __resetBookChaptersCacheForTests()
  __resetChaptersCacheForTests()
  __resetChapterScopeCacheForTests()
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  globalThis.fetch = realFetch
  __resetRemoteRouteCacheForTests()
  __resetBookChaptersCacheForTests()
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

// ── id format ────────────────────────────────────────────────────────────────

describe("parseChapterId", () => {
  it("accepts the number and page forms the chapters list emits", () => {
    expect(parseChapterId("d_ipa7:bab-2")).toEqual({ documentId: "d_ipa7", number: 2, page: null })
    expect(parseChapterId(" cmabc123:p14 ")).toEqual({ documentId: "cmabc123", number: null, page: 14 })
  })

  it("rejects anything else", () => {
    for (const bad of ["bab-2", "d_ipa7", "d_ipa7:bab-0", "d_ipa7:bab-x", "d_ipa7:chapter-2", "a:b:bab-1", ":bab-1", "d_ipa7:p-1"]) {
      expect(parseChapterId(bad)).toBeNull()
    }
  })
})

describe("withChapterIds", () => {
  const ch = (number: number | null, page: number | null): Chapter => ({
    title: "T", number, page, documentId: "d1", documentTitle: "Buku",
  })

  it("gives bab-N to the first occurrence of a number and the page form to repeats", () => {
    const out = withChapterIds([ch(1, 3), ch(1, 9), ch(null, 12), ch(null, null)])
    expect(out.map((c) => c.id)).toEqual(["d1:bab-1", "d1:p9", "d1:p12", undefined])
  })
})

describe("matchingSection", () => {
  it("takes the section whose title and page span are the chapter's", () => {
    expect(matchingSection(STRUCTURE.sections, { title: "Zat dan Perubahannya", start: 30, end: 49 })?.id).toBe("s5")
  })

  it("rejects a section that is only part of the chapter", () => {
    expect(matchingSection(STRUCTURE.sections, { title: "Wujud Zat", start: 31, end: 49 })).toBeNull()
  })

  it("rejects a page-span match with a different title", () => {
    expect(matchingSection(STRUCTURE.sections, { title: "Hakikat Ilmu Sains", start: 30, end: 49 })).toBeNull()
  })
})

// ── resolution: positive controls ────────────────────────────────────────────

describe("resolveChapterScope — the owner's chapter (positive control)", () => {
  it("resolves a chapter with a matching outline section to that section", async () => {
    const r = await resolveChapterScope("d_ipa7:bab-2", ["g_ipa7"], "IPA")
    expect(r).toEqual({
      ok: true,
      scope: {
        chapterId: "d_ipa7:bab-2",
        title: expect.any(String),
        groupIds: ["g_ipa7"],
        remote: { documentIds: ["kbdoc-ipa7"], section: "s5" },
      },
    })
    // The KB copy is looked up inside the routed knowledge base only.
    const listCall = String(fetchMock.mock.calls[0][0])
    expect(listCall).toContain("externalRef=d_ipa7")
    expect(listCall).toContain("knowledgeBaseIds=kb-ipa7")
  })

  it("falls back to the chapter's page range when no section matches", async () => {
    const r = await resolveChapterScope("d_ipa7:bab-1", ["g_ipa7"])
    expect(r.ok && r.scope.remote).toEqual({ documentIds: ["kbdoc-ipa7"], pageRange: { start: 8, end: 29 } })
  })

  it("ends the last chapter at the KB copy's last page", async () => {
    const r = await resolveChapterScope("d_ipa7:bab-3", ["g_ipa7"])
    expect(r.ok && r.scope.remote).toEqual({ documentIds: ["kbdoc-ipa7"], pageRange: { start: 50, end: 119 } })
  })

  it("resolves through a grade group's subtree (grade-bound assistants)", async () => {
    const r = await resolveChapterScope("d_ipa7:bab-2", ["g_smp7"])
    expect(r.ok && r.scope.groupIds).toEqual(["g_ipa7"])
  })

  it("caches the KB outline per book", async () => {
    await resolveChapterScope("d_ipa7:bab-2", ["g_ipa7"])
    const calls = fetchMock.mock.calls.length
    await resolveChapterScope("d_ipa7:bab-1", ["g_ipa7"])
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})

// ── resolution: denials ──────────────────────────────────────────────────────

describe("resolveChapterScope — tenancy", () => {
  it("refuses another grade's chapter with 400, before anything reaches the KB", async () => {
    // Positive control in the same scope: the owner's chapter resolves.
    expect((await resolveChapterScope("d_ipa7:bab-2", ["g_ipa7"])).ok).toBe(true)
    fetchMock.mockClear()

    const r = await resolveChapterScope("d_ipa8:bab-1", ["g_ipa7"])
    expect(r).toMatchObject({ ok: false, status: 400, type: "invalid_request_error", code: "unknown_chapter" })
    expect(fetchMock).not.toHaveBeenCalled()
    // The lookup was confined to the request's groups (and their subtree).
    const where = documentFindFirst.mock.calls.at(-1)![0].where
    expect(where.id).toBe("d_ipa8")
    expect(where.groups.some.groupId.in).toEqual(["g_ipa7"])
  })

  it("answers a foreign chapter exactly like one that never existed (no probing)", async () => {
    const foreign = await resolveChapterScope("d_ipa8:bab-1", ["g_ipa7"])
    const missing = await resolveChapterScope("d_nope:bab-1", ["g_ipa7"])
    expect(foreign.ok || missing.ok).toBe(false)
    if (!foreign.ok && !missing.ok) {
      expect(foreign.status).toBe(missing.status)
      expect(foreign.code).toBe(missing.code)
      expect(foreign.message.replace("d_ipa8", "X")).toBe(missing.message.replace("d_nope", "X"))
    }
  })

  it("refuses a chapter of a sibling subject when the request named one subject", async () => {
    const r = await resolveChapterScope("d_mtk7:bab-1", ["g_ipa7"])
    expect(r).toMatchObject({ ok: false, status: 400, code: "unknown_chapter" })
  })

  it("refuses when the request resolved to no knowledge base", async () => {
    expect(await resolveChapterScope("d_ipa7:bab-2", undefined)).toMatchObject({ ok: false, status: 400 })
    expect(documentFindFirst).not.toHaveBeenCalled()
  })
})

describe("resolveChapterScope — other errors", () => {
  it("rejects a malformed id with 400 invalid_chapter", async () => {
    expect(await resolveChapterScope("bab-2", ["g_ipa7"])).toMatchObject({ ok: false, status: 400, code: "invalid_chapter" })
    expect(documentFindFirst).not.toHaveBeenCalled()
  })

  it("rejects a chapter number the book does not have", async () => {
    expect(await resolveChapterScope("d_ipa7:bab-9", ["g_ipa7"])).toMatchObject({ ok: false, status: 400, code: "unknown_chapter" })
  })

  it("rejects a chapter of a subject not served by rantai-kb, without searching", async () => {
    const r = await resolveChapterScope("d_mtk7:bab-1", ["g_mtk7"])
    expect(r).toMatchObject({ ok: false, status: 400, code: "chapter_not_supported" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rejects when the remote KB is not configured at all", async () => {
    delete process.env.KB_REMOTE_URL
    expect(await resolveChapterScope("d_ipa7:bab-2", ["g_ipa7"])).toMatchObject({ ok: false, status: 400, code: "chapter_not_supported" })
  })

  it("answers 503 when the KB cannot be reached", async () => {
    installFetch(true)
    expect(await resolveChapterScope("d_ipa7:bab-2", ["g_ipa7"])).toMatchObject({
      ok: false, status: 503, type: "server_error", code: "chapter_unavailable",
    })
  })

  it("rejects a book that has no copy in the routed knowledge base", async () => {
    delete KB_DOCS.d_ipa7
    try {
      expect(await resolveChapterScope("d_ipa7:bab-2", ["g_ipa7"])).toMatchObject({
        ok: false, status: 400, code: "chapter_not_searchable",
      })
    } finally {
      KB_DOCS.d_ipa7 = { id: "kbdoc-ipa7", kb: "kb-ipa7" }
    }
  })
})

describe("chapter overview requests", () => {
  const scope = {
    chapterId: "doc1:bab-2",
    title: "Usaha dan Pesawat Sederhana",
    groupIds: ["g1"],
    remote: { documentIds: ["kb1"] as [string], pageRange: { start: 94, end: 123 } },
  }

  it("puts the chapter title in front of a request about the chapter as a whole", async () => {
    const { chapterRetrievalQuery, isChapterOverviewRequest } = await import("@/features/agent-api/chapter-scope")
    for (const q of ["Jelaskan materi utama bab ini", "rangkum bab ini", "ajari aku", "Ringkasan materi ini dong", "summarize this chapter"]) {
      expect(isChapterOverviewRequest(q)).toBe(true)
      expect(chapterRetrievalQuery(scope, q, q)).toBe(`Usaha dan Pesawat Sederhana. ${q}`)
    }
  })

  it("searches a specific or off-topic question as sent, so the grounding gate still applies", async () => {
    const { chapterRetrievalQuery } = await import("@/features/agent-api/chapter-scope")
    for (const q of ["apa itu tuas?", "resep nasi goreng", "siapa presiden pertama indonesia"]) {
      expect(chapterRetrievalQuery(scope, q, q)).toBe(q)
    }
  })

  it("leaves a request without a chapter alone", async () => {
    const { chapterRetrievalQuery } = await import("@/features/agent-api/chapter-scope")
    expect(chapterRetrievalQuery(undefined, "rangkum bab ini", "rangkum bab ini")).toBe("rangkum bab ini")
  })
})
