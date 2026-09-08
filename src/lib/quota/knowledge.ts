import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"

/** Any client that can run the quota reads — the global client or a `$transaction` tx. */
type QuotaDb = Pick<Prisma.TransactionClient, "organization" | "document">

export interface QuotaCheckResult {
  allowed: boolean
  reason?: string
  current: { documents: number; storageBytes: number }
  limits: { maxDocuments: number | null; maxStorageBytes: number | null }
}

/**
 * Pre-upload quota check. Returns { allowed: false, reason } when the org has
 * hit either the document-count cap or the cumulative storage-bytes cap, so
 * the caller can reject with 413/422 before touching S3 or the chunker.
 *
 * Both limits are nullable on Organization — null means unlimited (default
 * for orgs created before this feature shipped). Personal / null-org uploads
 * are always allowed.
 */
export async function checkKnowledgeQuota(
  organizationId: string | null,
  incomingBytes: number,
  db: QuotaDb = prisma
): Promise<QuotaCheckResult> {
  if (!organizationId) {
    return {
      allowed: true,
      current: { documents: 0, storageBytes: 0 },
      limits: { maxDocuments: null, maxStorageBytes: null },
    }
  }

  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { maxDocuments: true, maxStorageBytes: true },
  })
  if (!org) {
    return {
      allowed: true,
      current: { documents: 0, storageBytes: 0 },
      limits: { maxDocuments: null, maxStorageBytes: null },
    }
  }

  const maxDocs = org.maxDocuments
  const maxBytes = org.maxStorageBytes !== null ? Number(org.maxStorageBytes) : null

  const noLimits = maxDocs === null && maxBytes === null
  if (noLimits) {
    return {
      allowed: true,
      current: { documents: 0, storageBytes: 0 },
      limits: { maxDocuments: null, maxStorageBytes: null },
    }
  }

  const [docCount, bytesAgg] = await Promise.all([
    db.document.count({
      where: { organizationId, deletedAt: null },
    }),
    db.document.aggregate({
      where: { organizationId, deletedAt: null, fileSize: { not: null } },
      _sum: { fileSize: true },
    }),
  ])
  const currentBytes = bytesAgg._sum.fileSize ?? 0

  if (maxDocs !== null && docCount + 1 > maxDocs) {
    return {
      allowed: false,
      reason: `Document quota exceeded: ${docCount}/${maxDocs}`,
      current: { documents: docCount, storageBytes: currentBytes },
      limits: { maxDocuments: maxDocs, maxStorageBytes: maxBytes },
    }
  }
  if (maxBytes !== null && currentBytes + incomingBytes > maxBytes) {
    return {
      allowed: false,
      reason: `Storage quota exceeded: ${currentBytes + incomingBytes} > ${maxBytes} bytes`,
      current: { documents: docCount, storageBytes: currentBytes },
      limits: { maxDocuments: maxDocs, maxStorageBytes: maxBytes },
    }
  }

  return {
    allowed: true,
    current: { documents: docCount, storageBytes: currentBytes },
    limits: { maxDocuments: maxDocs, maxStorageBytes: maxBytes },
  }
}

export class KnowledgeQuotaExceededError extends Error {
  readonly quota: QuotaCheckResult
  constructor(organizationId: string, quota: QuotaCheckResult) {
    super(quota.reason ?? `Knowledge base quota exceeded for organization ${organizationId}`)
    this.name = "KnowledgeQuotaExceededError"
    this.quota = quota
  }
}

/** Postgres serialization failure (40001) as Prisma reports it. */
const PRISMA_SERIALIZATION_FAILURE = "P2034"
const QUOTA_TX_ATTEMPTS = 3

/**
 * Atomic "check quota, then create" (CG-E4). `checkKnowledgeQuota` alone is a
 * count/sum read; N concurrent uploads that each pass the read and then insert
 * all land, and the org ends up over `maxDocuments` / `maxStorageBytes`.
 *
 * Re-running the check inside a SERIALIZABLE transaction together with the
 * insert closes that window: two transactions that both count and both insert
 * form a read/write cycle, so Postgres aborts one with 40001 (Prisma P2034).
 * The loser is retried and re-checks against the winner's committed row.
 *
 * Callers should still run the cheap pre-check before uploading bytes so a
 * clearly-over-quota request is rejected before S3/extraction; this guard is
 * the one that is actually correct under concurrency.
 *
 * Throws `KnowledgeQuotaExceededError` when the quota is hit; rethrows anything
 * else from `create`.
 */
export async function createWithinKnowledgeQuota<T>(
  organizationId: string | null,
  incomingBytes: number,
  create: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const quota = await checkKnowledgeQuota(organizationId, incomingBytes, tx)
          if (!quota.allowed) {
            throw new KnowledgeQuotaExceededError(organizationId ?? "", quota)
          }
          return create(tx)
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          // Only two aggregate reads + one insert run inside; the bounds exist
          // so pool queuing under CI contention is a timeout, not a hang
          // (AGENTS.md §4).
          maxWait: 10_000,
          timeout: 10_000,
        }
      )
    } catch (err) {
      const isSerializationFailure =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === PRISMA_SERIALIZATION_FAILURE
      if (isSerializationFailure && attempt < QUOTA_TX_ATTEMPTS) continue
      throw err
    }
  }
}
