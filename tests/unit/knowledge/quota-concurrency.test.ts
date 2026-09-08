import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * CG-E4: N concurrent uploads must not all pass a quota of 3 (AGENTS.md §3 —
 * sequential calls are not a concurrency test). The prisma stand-in serialises
 * `$transaction` callbacks (a mutex, the way SERIALIZABLE effectively behaves
 * for this count-then-insert shape) and keeps an in-memory document table, so
 * a check that runs *outside* the transaction sees the same empty table five
 * times, while a check *inside* sees each committed row.
 */
type Row = { organizationId: string; fileSize: number | null; deletedAt: null }

const state = {
  docs: [] as Row[],
  limits: { maxDocuments: 3 as number | null, maxStorageBytes: null as bigint | null },
}

function makeClient() {
  return {
    organization: {
      findUnique: vi.fn(async () => ({ ...state.limits })),
    },
    document: {
      count: vi.fn(async () => state.docs.length),
      aggregate: vi.fn(async () => ({
        _sum: { fileSize: state.docs.reduce((n, d) => n + (d.fileSize ?? 0), 0) || null },
      })),
      create: vi.fn(async ({ data }: { data: Row }) => {
        state.docs.push(data)
        return { id: `doc_${state.docs.length}`, ...data }
      }),
    },
  }
}

let chain: Promise<unknown> = Promise.resolve()
const prismaMock = {
  ...makeClient(),
  $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => {
    // Serialise: each callback starts only after the previous one settled.
    const run = chain.then(() => fn(makeClient()))
    chain = run.catch(() => undefined)
    return run
  }),
}

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))

const { createWithinKnowledgeQuota, KnowledgeQuotaExceededError } = await import("@/lib/quota/knowledge")

describe("createWithinKnowledgeQuota", () => {
  beforeEach(() => {
    state.docs = []
    state.limits = { maxDocuments: 3, maxStorageBytes: null }
    chain = Promise.resolve()
  })

  it("lets exactly maxDocuments of 5 concurrent creates through", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        createWithinKnowledgeQuota("org_1", 10, (tx) =>
          tx.document.create({ data: { organizationId: "org_1", fileSize: 10, deletedAt: null } as never })
        )
      )
    )
    const ok = results.filter((r) => r.status === "fulfilled")
    const rejected = results.filter((r) => r.status === "rejected")
    expect(ok).toHaveLength(3)
    expect(rejected).toHaveLength(2)
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(KnowledgeQuotaExceededError)
    }
    expect(state.docs).toHaveLength(3)
  })

  it("positive control: the owner under quota gets its row", async () => {
    const created = await createWithinKnowledgeQuota("org_1", 10, (tx) =>
      tx.document.create({ data: { organizationId: "org_1", fileSize: 10, deletedAt: null } as never })
    )
    expect(created).toMatchObject({ id: "doc_1" })
    expect(state.docs).toHaveLength(1)
  })

  it("enforces the storage-bytes cap under concurrency too", async () => {
    state.limits = { maxDocuments: null, maxStorageBytes: BigInt(25) }
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        createWithinKnowledgeQuota("org_1", 10, (tx) =>
          tx.document.create({ data: { organizationId: "org_1", fileSize: 10, deletedAt: null } as never })
        )
      )
    )
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2)
    expect(state.docs).toHaveLength(2)
  })

  it("null org / no limits: never blocks", async () => {
    await createWithinKnowledgeQuota(null, 10, async () => "ok")
    state.limits = { maxDocuments: null, maxStorageBytes: null }
    await expect(createWithinKnowledgeQuota("org_1", 10, async () => "ok")).resolves.toBe("ok")
  })
})
