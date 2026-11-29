/**
 * Unit tests for the precomputed book-chapters source (KB_CHAPTERS_FILE).
 *
 * The loaded file must be authoritative for the books it covers: their
 * chapters (and topics) come straight from it, with no S3 sidecar read or
 * write, no outline parse, no KB page texts and no chunk scan. Books it does
 * not cover keep the old path — that positive control is what tells a served
 * precomputed chapter apart from a route that simply stopped building any.
 *
 * Every slow source and prisma are mocked; the route is exercised end to end
 * with the same where-shaped document stand-in as agent-api-chapters.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// ── module mocks ─────────────────────────────────────────────────────────────

const assistantFindUnique = vi.fn()
const groupFindMany = vi.fn()
const documentFindMany = vi.fn()

vi.mock("@/lib/prisma", () => ({
  prisma: {
    assistant: { findUnique: (...a: unknown[]) => assistantFindUnique(...a) },
    knowledgeBaseGroup: { findMany: (...a: unknown[]) => groupFindMany(...a) },
    document: { findMany: (...a: unknown[]) => documentFindMany(...a) },
  },
}))

vi.mock("@/features/agent-api-keys/repository", () => ({
  findAgentApiKeyByHash: vi.fn(async () => null),
  findAgentApiKeyByKey: vi.fn(async (key: string) => ({
    id: "key_k7",
    keyHash: null,
    assistantId: "asst_k7",
    enabled: true,
    expiresAt: null,
    scopes: ["chat", "chat:stream"],
    ipWhitelist: [],
    key,
  })),
  findAgentApiKeyById: vi.fn(),
  findAgentApiKeysByOrganization: vi.fn(),
  findAgentApiKeysByAssistantId: vi.fn(),
  findAssistantById: vi.fn(async () => ({ id: "asst_k7", name: "Elise Kelas 7 — Tanya", emoji: null })),
  createAgentApiKey: vi.fn(),
  updateAgentApiKey: vi.fn(async () => ({})),
  deleteAgentApiKey: vi.fn(),
  incrementAgentApiKeyUsage: vi.fn(async () => ({})),
}))

const downloadFileMock = vi.fn()
const uploadFileMock = vi.fn()
vi.mock("@/lib/s3", () => ({
  downloadFile: (...a: unknown[]) => downloadFileMock(...a),
  uploadFile: (...a: unknown[]) => uploadFileMock(...a),
}))

const readPdfOutlineMock = vi.fn()
vi.mock("@/features/agent-api/pdf-outline", () => ({
  readPdfOutline: (...a: unknown[]) => readPdfOutlineMock(...a),
}))

const listDocumentChunkTextsMock = vi.fn()
vi.mock("@/features/agent-api/chunk-texts", () => ({
  listDocumentChunkTexts: (...a: unknown[]) => listDocumentChunkTextsMock(...a),
}))

const remoteDocumentTextsMock = vi.fn()
vi.mock("@/lib/kb-client/remote-structure", () => ({
  remoteDocumentTexts: (...a: unknown[]) => remoteDocumentTextsMock(...a),
  // Bound by chapter-scope.ts and never called here. bun's vi.mock registry
  // is process-global, so this stub outlives the file: it passes through to
  // the REAL module (query-busted specifier, the agent-api-uat-chat pattern)
  // so a later file's chapter-scope tests are not answered by a stub.
  remoteDocumentOutline: (...a: unknown[]) => {
    // A variable specifier: tsc cannot resolve the "?real" query form.
    const real: string = "../../src/lib/kb-client/remote-structure.ts?real=book-chapters"
    return import(/* @vite-ignore */ real).then(
      (m: { remoteDocumentOutline: (...x: unknown[]) => Promise<unknown> }) => m.remoteDocumentOutline(...a),
    )
  },
}))

import { GET as chaptersRoute } from "@/app/api/v1/mapel/chapters/route"
import { __resetChaptersCacheForTests } from "@/features/agent-api/chapters"
import { __resetRemoteRouteCacheForTests } from "@/lib/kb-client/routing"
import {
  bookChaptersInForce,
  __resetBookChaptersCacheForTests,
} from "@/lib/kb-client/book-chapters"

/** The chapter list without the additive `id` field (2026-11-29), so these
 *  assertions keep pinning the pre-existing shape; ids are asserted
 *  explicitly where they matter. */
const withoutIds = (data: Array<Record<string, unknown>>) => data.map(({ id: _id, ...rest }) => rest)

// ── fixtures ────────────────────────────────────────────────────────────────

const ORG = "org-ugm"
const KELAS_7 = { organizationId: ORG, knowledgeBaseGroupIds: ["g_ipa7"] }
const GROUPS = [{ id: "g_ipa7", name: "IPA — Kelas 7", parentId: null, organizationId: ORG, docCount: 2 }]
const DOCS = [
  {
    id: "doc-ipa-a",
    title: "Buku IPA VII A",
    s3Key: "documents/org-ugm/doc-ipa-a/ipa-a.pdf",
    fileType: "pdf",
    updatedAt: new Date("2026-11-01T08:00:00.000Z"),
    groupIds: ["g_ipa7"],
  },
  {
    id: "doc-ipa-b",
    title: "Buku IPA VII B",
    s3Key: "documents/org-ugm/doc-ipa-b/ipa-b.pdf",
    fileType: "pdf",
    updatedAt: new Date("2026-11-02T08:00:00.000Z"),
    groupIds: ["g_ipa7"],
  },
]

interface GroupWhere {
  organizationId?: string | null
  OR?: Array<{ id?: { in: string[] }; parentId?: { in: string[] } }>
  parentId?: { in: string[] }
}

const answerGroupFindMany = async (args?: { where?: GroupWhere }) => {
  const where = args?.where
  let rows = GROUPS
  if (where && "organizationId" in where) rows = rows.filter((g) => g.organizationId === where.organizationId)
  const or = where?.OR
  if (Array.isArray(or)) {
    const ids = new Set(or.flatMap((c) => c?.id?.in ?? []))
    const parents = new Set(or.flatMap((c) => c?.parentId?.in ?? []))
    rows = rows.filter((g) => ids.has(g.id) || parents.has(g.parentId ?? ""))
  }
  const parentId = where?.parentId
  if (parentId && Array.isArray(parentId.in)) rows = rows.filter((g) => parentId.in.includes(g.parentId ?? ""))
  return rows.map((g) => ({ id: g.id, name: g.name, parentId: g.parentId, _count: { documents: g.docCount } }))
}

interface DocumentWhere {
  groups?: { some?: { groupId?: { in?: string[] } } }
}

const answerDocumentFindMany = async (args?: { where?: DocumentWhere }) => {
  const inGroups = args?.where?.groups?.some?.groupId?.in
  const rows = Array.isArray(inGroups) ? DOCS.filter((d) => d.groupIds.some((g) => inGroups.includes(g))) : []
  return rows.map((d) => ({
    id: d.id,
    title: d.title,
    s3Key: d.s3Key,
    fileType: d.fileType,
    updatedAt: d.updatedAt,
  }))
}

const PRE_A = {
  source: "outline",
  pages: 212,
  chapters: [
    {
      number: 1,
      title: "Di Mana Indonesia Berada",
      page: 12,
      printedPage: 1,
      topics: [
        { title: "Letak Geografis Indonesia", page: 14 },
        { title: "Kawasan Indonesia", page: 18 },
      ],
    },
    { number: 2, title: "Keanekaragaman Hayati", page: 40, printedPage: 29 },
  ],
}
const PRE_B = {
  source: "toc",
  pages: 180,
  chapters: [{ number: 1, title: "Suhu dan Kalor", page: 8, printedPage: 3 }],
}

const FROM_PRE_A = [
  {
    title: "Di Mana Indonesia Berada",
    number: 1,
    page: 12,
    documentId: "doc-ipa-a",
    documentTitle: "Buku IPA VII A",
    topics: [
      { title: "Letak Geografis Indonesia", page: 14 },
      { title: "Kawasan Indonesia", page: 18 },
    ],
  },
  {
    title: "Keanekaragaman Hayati",
    number: 2,
    page: 40,
    documentId: "doc-ipa-a",
    documentTitle: "Buku IPA VII A",
  },
]

// ── environment plumbing ────────────────────────────────────────────────────

const ENV_KEYS = [
  "KB_CHAPTERS_FILE",
  "KB_REMOTE_URL",
  "KB_REMOTE_API_KEY",
  "KB_REMOTE_ROUTES_FILE",
] as const
const savedEnv: Record<string, string | undefined> = {}
let dir = ""

const chaptersFile = () => join(dir, "chapters.json")
const resetChapters = () => __resetBookChaptersCacheForTests({ statIntervalMs: 0 })

function writeChapters(raw: string): string {
  const file = chaptersFile()
  writeFileSync(file, raw)
  process.env.KB_CHAPTERS_FILE = file
  resetChapters()
  return file
}
const writeBooks = (books: unknown) =>
  writeChapters(JSON.stringify({ version: 1, generated: "2026-11-20T00:00:00.000Z", books }))

/** Force a new mtime even when two writes land in the same millisecond. */
const bumpMtime = (file: string) => {
  const seconds = Date.now() / 1000 + 10
  utimesSync(file, seconds, seconds)
}

async function getJson(mapel = "IPA"): Promise<{ status: number; body: Record<string, any> }> {
  const url = `http://app.test/api/v1/mapel/chapters?mapel=${encodeURIComponent(mapel)}`
  const res = await chaptersRoute(new Request(url, { headers: { authorization: "Bearer rantai_sk_test" } }))
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key]
  delete process.env.KB_CHAPTERS_FILE
  dir = mkdtempSync(join(tmpdir(), "bookchapters-"))

  // Source 2 is enabled for this group, so "no slow source was called" is a
  // real assertion rather than a source that was never reachable.
  const routesFile = join(dir, "routes.json")
  writeFileSync(
    routesFile,
    JSON.stringify({ version: 1, routes: { g_ipa7: { remoteKbId: "kb-ipa7", enabled: true } } }),
  )
  process.env.KB_REMOTE_URL = "http://kb.test"
  process.env.KB_REMOTE_API_KEY = "kb-key"
  process.env.KB_REMOTE_ROUTES_FILE = routesFile
  __resetRemoteRouteCacheForTests({ statIntervalMs: 0 })
  resetChapters()
  __resetChaptersCacheForTests()

  assistantFindUnique.mockReset()
  assistantFindUnique.mockResolvedValue(KELAS_7)
  groupFindMany.mockReset()
  groupFindMany.mockImplementation(answerGroupFindMany)
  documentFindMany.mockReset()
  documentFindMany.mockImplementation(answerDocumentFindMany)

  downloadFileMock.mockReset()
  downloadFileMock.mockImplementation(async (key: string) => Buffer.from(`pdf-bytes:${key}`))
  uploadFileMock.mockReset()
  uploadFileMock.mockImplementation(async (key: string) => ({ key, url: "", size: 0 }))
  readPdfOutlineMock.mockReset()
  readPdfOutlineMock.mockResolvedValue([])
  listDocumentChunkTextsMock.mockReset()
  listDocumentChunkTextsMock.mockResolvedValue([])
  remoteDocumentTextsMock.mockReset()
  remoteDocumentTextsMock.mockResolvedValue(null)
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  __resetRemoteRouteCacheForTests()
  resetChapters()
  __resetChaptersCacheForTests()
  rmSync(dir, { recursive: true, force: true })
})

// ── the file ────────────────────────────────────────────────────────────────

describe("bookChaptersInForce", () => {
  it("off when no file is configured or the file is absent", () => {
    expect(bookChaptersInForce().size).toBe(0)
    expect(bookChaptersInForce().get("doc-ipa-a")).toBeNull()

    process.env.KB_CHAPTERS_FILE = chaptersFile()
    resetChapters()
    expect(bookChaptersInForce().size).toBe(0)
  })

  it("counts only valid books and keeps a malformed entry from masking the rest", () => {
    writeBooks({
      "doc-ipa-a": PRE_A,
      "doc-ipa-b": { source: "toc", pages: 180, chapters: [{ title: "no number or page" }] },
      "doc-broken": "not a book",
    })
    const loaded = bookChaptersInForce()
    expect(loaded.size).toBe(1)
    expect(loaded.get("doc-ipa-a")?.[0].title).toBe("Di Mana Indonesia Berada")
    expect(loaded.get("doc-ipa-a")?.[0].topics).toEqual([
      { title: "Letak Geografis Indonesia", page: 14 },
      { title: "Kawasan Indonesia", page: 18 },
    ])
    expect(loaded.get("doc-ipa-b")).toBeNull()
    expect(loaded.get("doc-broken")).toBeNull()
    expect(loaded.get(null)).toBeNull()
  })

  it("keeps the last good file when a rewrite is invalid, then reloads a good rewrite", () => {
    const file = writeBooks({ "doc-ipa-a": PRE_A })
    expect(bookChaptersInForce().get("doc-ipa-a")?.[0].title).toBe("Di Mana Indonesia Berada")

    // Rewrite the same path without dropping the cache: the loader must
    // notice the mtime change, fail to parse, and keep what it had.
    writeFileSync(file, "{not json")
    bumpMtime(file)
    expect(bookChaptersInForce().get("doc-ipa-a")?.[0].title).toBe("Di Mana Indonesia Berada")

    writeFileSync(file, JSON.stringify({ version: 1, books: { "doc-ipa-a": PRE_B } }))
    bumpMtime(file)
    expect(bookChaptersInForce().get("doc-ipa-a")?.[0].title).toBe("Suhu dan Kalor")
  })

  it("removing the file switches the source off again", () => {
    const file = writeBooks({ "doc-ipa-a": PRE_A })
    expect(bookChaptersInForce().size).toBe(1)
    rmSync(file)
    expect(bookChaptersInForce().size).toBe(0)
    expect(bookChaptersInForce().get("doc-ipa-a")).toBeNull()
  })
})

// ── the route ───────────────────────────────────────────────────────────────

describe("GET /api/v1/mapel/chapters with a precomputed file", () => {
  it("a covered book returns its chapters and topics without touching any slow source", async () => {
    writeBooks({ "doc-ipa-a": PRE_A, "doc-ipa-b": PRE_B })
    // Every slow source would answer if it were called.
    readPdfOutlineMock.mockResolvedValue([
      { title: "Bab 9 Outline", page: 1 },
      { title: "Bab 10 Outline", page: 2 },
    ])
    listDocumentChunkTextsMock.mockImplementation(async () => [{ page: 1, text: "Bab 7 Chunk" }])
    remoteDocumentTextsMock.mockImplementation(async () => [{ page: 1, text: "Bab 8 KB" }])

    const { status, body } = await getJson()

    expect(status).toBe(200)
    expect(withoutIds(body.data)).toEqual([
      ...FROM_PRE_A,
      {
        title: "Suhu dan Kalor",
        number: 1,
        page: 8,
        documentId: "doc-ipa-b",
        documentTitle: "Buku IPA VII B",
      },
    ])
    // No sidecar GET/POST and no PDF/KB/chunk read for either book.
    expect(downloadFileMock).not.toHaveBeenCalled()
    expect(uploadFileMock).not.toHaveBeenCalled()
    expect(readPdfOutlineMock).not.toHaveBeenCalled()
    expect(remoteDocumentTextsMock).not.toHaveBeenCalled()
    expect(listDocumentChunkTextsMock).not.toHaveBeenCalled()
  })

  it("positive control: a book absent from the file keeps the old path", async () => {
    writeBooks({ "doc-ipa-a": PRE_A })
    readPdfOutlineMock.mockImplementation(async (buffer: Buffer) =>
      buffer.toString().includes("doc-ipa-b")
        ? [
            { title: "Bab I Suhu dari PDF", page: 41 },
            { title: "Bab II Kalor dari PDF", page: 88 },
          ]
        : [],
    )

    const { status, body } = await getJson()

    expect(status).toBe(200)
    expect(withoutIds(body.data)).toEqual([
      ...FROM_PRE_A,
      {
        title: "Suhu dari PDF",
        number: 1,
        page: 41,
        documentId: "doc-ipa-b",
        documentTitle: "Buku IPA VII B",
      },
      {
        title: "Kalor dari PDF",
        number: 2,
        page: 88,
        documentId: "doc-ipa-b",
        documentTitle: "Buku IPA VII B",
      },
    ])
    // The absent book went through the old sources, including its sidecar…
    expect(downloadFileMock).toHaveBeenCalledWith("documents/org-ugm/doc-ipa-b/ipa-b.pdf")
    expect(uploadFileMock).toHaveBeenCalledWith(
      "documents/org-ugm/doc-ipa-b/assets/chapters.json",
      expect.any(Buffer),
      "application/json",
    )
    // …while the covered book reached none of them.
    expect(downloadFileMock.mock.calls.map((c) => c[0] as string).some((k) => k.includes("doc-ipa-a"))).toBe(false)
    expect(readPdfOutlineMock).toHaveBeenCalledTimes(1)
    expect(listDocumentChunkTextsMock).not.toHaveBeenCalled()
  })

  it("an invalid file is ignored and the old sources answer", async () => {
    writeChapters("{not json")
    listDocumentChunkTextsMock.mockImplementation(async (docId: string) => [
      { page: 5, text: `Bab 1 Materi ${docId}` },
    ])

    const { status, body } = await getJson()

    expect(status).toBe(200)
    expect(withoutIds(body.data)).toEqual([
      {
        title: "Materi doc-ipa-a",
        number: 1,
        page: 5,
        documentId: "doc-ipa-a",
        documentTitle: "Buku IPA VII A",
      },
      {
        title: "Materi doc-ipa-b",
        number: 1,
        page: 5,
        documentId: "doc-ipa-b",
        documentTitle: "Buku IPA VII B",
      },
    ])
  })

  it("the file removed → source off, old sources answer again", async () => {
    const file = writeBooks({ "doc-ipa-a": PRE_A, "doc-ipa-b": PRE_B })
    expect(bookChaptersInForce().size).toBe(2)
    rmSync(file)
    listDocumentChunkTextsMock.mockImplementation(async (docId: string) => [
      { page: 5, text: `Bab 2 Materi ${docId}` },
    ])

    const { status, body } = await getJson()

    expect(status).toBe(200)
    expect(body.data.map((c: { title: string }) => c.title)).toEqual(["Materi doc-ipa-a", "Materi doc-ipa-b"])
    expect(listDocumentChunkTextsMock).toHaveBeenCalledWith("doc-ipa-a")
  })
})
