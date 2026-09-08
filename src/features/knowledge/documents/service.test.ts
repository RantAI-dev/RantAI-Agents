import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  createKnowledgeDocumentForDashboard,
  deleteKnowledgeDocumentForDashboard,
  getKnowledgeDocumentForDashboard,
  getKnowledgeDocumentIntelligence,
  listKnowledgeDocumentsForDashboard,
  updateKnowledgeDocumentForDashboard,
} from "./service"
import * as repository from "./repository"

vi.mock("./repository", () => ({
  createKnowledgeDocument: vi.fn(),
  deleteKnowledgeDocument: vi.fn(),
  findKnowledgeDocumentAccessById: vi.fn(),
  findKnowledgeDocumentById: vi.fn(),
  listKnowledgeDocumentsByScope: vi.fn(),
  replaceKnowledgeDocumentContent: vi.fn(),
  restoreKnowledgeDocument: vi.fn(),
  softDeleteKnowledgeDocument: vi.fn(),
  countKnowledgeDocumentsForScope: vi.fn(),
  updateKnowledgeDocumentMetadata: vi.fn(),
  updateKnowledgeDocumentWithGroups: vi.fn(),
}))

// The Document row is created inside the quota transaction (CG-E4), so the
// service reaches prisma directly for that one write; the repository mock
// above no longer sees it.
const txDocumentCreate = vi.fn()
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { findUnique: vi.fn(async () => ({ maxDocuments: null, maxStorageBytes: null })) },
        document: { create: txDocumentCreate, count: vi.fn(async () => 0), aggregate: vi.fn() },
      })
    ),
    document: { update: vi.fn(), delete: vi.fn() },
  },
}))

vi.mock("@/lib/rag", () => ({
  detectFileType: vi.fn(),
  generateEmbeddings: vi.fn(),
  getDocumentChunkCount: vi.fn(),
  getDocumentChunkCounts: vi.fn(async () => new Map<string, number>()),
  deleteChunksByDocumentId: vi.fn(),
  smartChunkDocument: vi.fn(),
  storeChunks: vi.fn(),
}))

vi.mock("@/lib/document-intelligence", () => ({
  extractEntities: vi.fn(),
  extractEntitiesAndRelations: vi.fn(),
}))

vi.mock("@/lib/surrealdb", () => ({
  getSurrealClient: vi.fn(),
}))

vi.mock("@/lib/s3", () => ({
  S3Paths: {
    document: vi.fn(() => "s3://bucket/doc"),
  },
  deleteFile: vi.fn(),
  getPresignedDownloadUrl: vi.fn(),
  uploadFile: vi.fn(),
  validateUpload: vi.fn(() => ({ valid: true })),
}))

vi.mock("@/lib/ocr", () => ({
  isPDFScanned: vi.fn(),
  processDocumentOCR: vi.fn(),
}))

describe("dashboard knowledge documents service", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("lists documents in scope", async () => {
    vi.mocked(repository.listKnowledgeDocumentsByScope).mockResolvedValue([
      {
        id: "doc_1",
        title: "Doc",
        categories: ["FAQ"],
        subcategory: null,
        fileType: "markdown",
        metadata: null,
        artifactType: null,
        fileSize: 12,
        s3Key: null,
        groups: [{ group: { id: "group_1", name: "Guides", color: "#fff" } }],
        createdAt: new Date("2024-01-01T00:00:00.000Z"),
        updatedAt: new Date("2024-01-02T00:00:00.000Z"),
      },
    ] as never)
    vi.mocked((await import("@/lib/rag")).getDocumentChunkCounts).mockResolvedValue(
      new Map([["doc_1", 3]])
    )

    const result = await listKnowledgeDocumentsForDashboard({
      organizationId: null,
      groupId: null,
    })

    expect(result[0]).toMatchObject({
      id: "doc_1",
      chunkCount: 3,
      groups: [{ id: "group_1", name: "Guides", color: "#fff" }],
    })
  })

  it("returns 404 when a document is missing", async () => {
    vi.mocked(repository.findKnowledgeDocumentById).mockResolvedValue(null)

    const result = await getKnowledgeDocumentForDashboard({
      documentId: "doc_missing",
      organizationId: null,
    })

    expect(result).toEqual({ status: 404, error: "Document not found" })
  })

  it("creates a JSON knowledge document", async () => {
    txDocumentCreate.mockResolvedValue({
      id: "doc_1",
      title: "Doc",
      categories: ["FAQ"],
      groups: [{ group: { id: "group_1", name: "Guides", color: "#fff" } }],
    } as never)
    // JSON content now always goes through the smart chunker + entity policy.
    vi.mocked((await import("@/lib/rag")).smartChunkDocument).mockResolvedValue([{ content: "chunk" }] as never)
    vi.mocked((await import("@/lib/rag")).generateEmbeddings).mockResolvedValue([[1, 2, 3]] as never)
    vi.mocked((await import("@/lib/document-intelligence")).extractEntitiesAndRelations).mockResolvedValue({
      entities: [],
      relations: [],
    } as never)

    const result = await createKnowledgeDocumentForDashboard({
      context: { userId: "user_1", organizationId: null, role: null },
      input: {
        kind: "json",
        title: "Doc",
        content: "Hello world",
        categories: ["FAQ"],
        groupIds: ["group_1"],
        useEnhanced: false,
        useCombined: true,
      } as never,
    })

    expect(result).toMatchObject({
      id: "doc_1",
      title: "Doc",
      chunkCount: 1,
      // JSON/prose runs the entity step under the per-type policy.
      enhanced: true,
    })
  })

  it("returns 413 when the in-transaction quota guard rejects the create", async () => {
    const { KnowledgeQuotaExceededError } = await import("@/lib/quota/knowledge")
    const { prisma } = await import("@/lib/prisma")
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(
      new KnowledgeQuotaExceededError("org_1", {
        allowed: false,
        reason: "Document quota exceeded: 3/3",
        current: { documents: 3, storageBytes: 0 },
        limits: { maxDocuments: 3, maxStorageBytes: null },
      })
    )

    const result = await createKnowledgeDocumentForDashboard({
      context: { userId: "user_1", organizationId: "org_1", role: "owner" },
      input: { kind: "json", title: "Doc", content: "Hello", categories: [], groupIds: [] } as never,
    })

    expect(result).toEqual({ status: 413, error: "Document quota exceeded: 3/3" })
    expect(txDocumentCreate).not.toHaveBeenCalled()
  })

  it("updates a document and its groups", async () => {
    vi.mocked(repository.findKnowledgeDocumentAccessById).mockResolvedValue({
      id: "doc_1",
      organizationId: null,
      s3Key: null,
    } as never)
    vi.mocked(repository.updateKnowledgeDocumentWithGroups).mockResolvedValue({
      id: "doc_1",
      title: "Doc",
      categories: ["FAQ"],
      subcategory: null,
      groups: [{ group: { id: "group_1", name: "Guides", color: "#fff" } }],
    } as never)

    const result = await updateKnowledgeDocumentForDashboard({
      documentId: "doc_1",
      organizationId: null,
      role: null,
      userId: null,
      input: {
        title: "Doc",
        categories: ["FAQ"],
        groupIds: ["group_1"],
      } as never,
    })

    expect(result).toMatchObject({
      id: "doc_1",
      groups: [{ id: "group_1", name: "Guides", color: "#fff" }],
    })
  })

  it("deletes a document after cleanup", async () => {
    vi.mocked(repository.findKnowledgeDocumentAccessById).mockResolvedValue({
      id: "doc_1",
      organizationId: null,
      s3Key: null,
    } as never)
    const client = {
      cleanupDocumentIntelligence: vi.fn().mockResolvedValue({
        deletedRelationTables: 0,
        entitiesDeleted: 0,
        chunksDeleted: 0,
      }),
    }
    vi.mocked((await import("@/lib/surrealdb")).getSurrealClient).mockResolvedValue(client as never)
    vi.mocked(repository.deleteKnowledgeDocument).mockResolvedValue({} as never)

    const result = await deleteKnowledgeDocumentForDashboard({
      documentId: "doc_1",
      organizationId: null,
      role: null,
      userId: null,
    })

    expect(result).toMatchObject({ success: true })
  })

  it("returns document intelligence data", async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce([
          [
            {
              id: "entity_1",
              name: "Policy",
              type: "topic",
              confidence: 0.9,
              document_id: "doc_1",
            },
          ],
        ])
        .mockResolvedValueOnce([{ tables: {} }]),
    }
    vi.mocked((await import("@/lib/surrealdb")).getSurrealClient).mockResolvedValue(client as never)

    const result = await getKnowledgeDocumentIntelligence({ documentId: "doc_1" })

    expect(result).toMatchObject({
      status: "completed",
      stats: {
        totalEntities: 1,
      },
    })
  })
})
