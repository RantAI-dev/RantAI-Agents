import { beforeEach, describe, expect, it, vi } from "vitest"

// CG-X3/CG-X1 regression for POST /api/chat/github-import: body is parsed,
// the target session must be the caller's in the active org, and the
// created Document carries the caller's organizationId (a null org reads
// as global to every tenant).

// vi.mock factories are hoisted above top-level const declarations, so the
// mocks they close over must come from vi.hoisted() rather than a plain const.
const { mockAuth, mockResolveActiveOrg, mockPrisma } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockResolveActiveOrg: vi.fn(),
  mockPrisma: {
    dashboardSession: { findFirst: vi.fn() },
    document: { create: vi.fn() },
  },
}))

vi.mock("@/lib/auth", () => ({
  auth: () => mockAuth(),
  handlers: {},
  signIn: vi.fn(),
  signOut: vi.fn(),
}))

vi.mock("@/lib/org-context", () => ({
  resolveActiveOrg: (...args: unknown[]) => mockResolveActiveOrg(...args),
}))

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }))

vi.mock("@/lib/github/fetch-repo", () => ({
  parseGithubUrl: () => ({ type: "repo", owner: "o", repo: "r", branch: "main" }),
  fetchRepoFiles: vi.fn().mockResolvedValue({
    files: [{ path: "a.ts", content: "x" }],
    totalSize: 200 * 1024, // above INLINE_THRESHOLD so the RAG path runs
    skippedCount: 0,
    truncated: false,
  }),
  concatenateFiles: () => "big",
}))
vi.mock("@/lib/rag/smart-chunker", () => ({
  smartChunkDocument: vi.fn().mockResolvedValue([
    { content: "c", metadata: { chunkIndex: 0 } },
  ]),
}))
vi.mock("@/lib/rag/embeddings", () => ({
  generateEmbeddings: vi.fn().mockResolvedValue([[0.1]]),
}))
vi.mock("@/lib/rag/chunker", () => ({ prepareChunkForEmbedding: () => "c" }))
vi.mock("@/lib/surrealdb", () => ({
  getSurrealClient: vi.fn().mockResolvedValue({ query: vi.fn() }),
}))

import { POST } from "@/app/api/chat/github-import/route"

function makeRequest(body: unknown): Request {
  return new Request("http://localhost/api/chat/github-import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("POST /api/chat/github-import", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.mockResolvedValue({ user: { id: "user_a" } })
    mockResolveActiveOrg.mockResolvedValue({ organizationId: "org_a" })
    mockPrisma.document.create.mockResolvedValue({ id: "doc_1" })
  })

  it("returns 400 on a body that is not a github.com URL", async () => {
    const res = await POST(makeRequest({ url: "https://evil.example/owner/repo" }))
    expect(res.status).toBe(400)
    expect(mockPrisma.document.create).not.toHaveBeenCalled()
  })

  it("returns 400 when url is missing", async () => {
    const res = await POST(makeRequest({ sessionId: "s1" }))
    expect(res.status).toBe(400)
  })

  it("returns 404 when the session is not the caller's in this org (negative)", async () => {
    mockPrisma.dashboardSession.findFirst.mockResolvedValue(null)

    const res = await POST(makeRequest({ url: "github.com/o/r", sessionId: "sess_foreign" }))

    expect(res.status).toBe(404)
    expect(mockPrisma.dashboardSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "sess_foreign", userId: "user_a", organizationId: "org_a" },
      }),
    )
    expect(mockPrisma.document.create).not.toHaveBeenCalled()
  })

  it("creates the document under the caller's organizationId (positive control)", async () => {
    mockPrisma.dashboardSession.findFirst.mockResolvedValue({ id: "sess_own" })

    const res = await POST(makeRequest({ url: "https://github.com/o/r", sessionId: "sess_own" }))

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ type: "rag", documentId: "doc_1" })
    expect(mockPrisma.document.create).toHaveBeenCalledTimes(1)
    expect(mockPrisma.document.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ organizationId: "org_a" }),
      }),
    )
  })
})
