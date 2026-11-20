/**
 * Hybrid Search Service
 *
 * Combines vector similarity search with knowledge graph traversal
 * Uses Reciprocal Rank Fusion (RRF) to merge results from different sources
 *
 * Features:
 * - Vector similarity search using SurrealDB
 * - Knowledge graph traversal (following entity relations)
 * - Reciprocal Rank Fusion (RRF) for combining results
 * - Optional reranking for improved relevance
 */

import { kb } from "@/lib/kb-runtime/runtime";
import type { VectorStore } from "@/lib/kb-runtime/ports";
import { generateEmbedding } from "./embeddings";
import { getDefaultReranker } from "./rerankers";
import { gateConfig, gateFigures } from "./figure-gate";
import { admissionRule, admit, describeRule } from "./figure-admission";
import { Entity } from "../document-intelligence/types";
import { getRagConfig } from "./config";
import { bm25Search } from "./bm25-search";
import { extractIdentifierTokens } from "./identifier-extraction";
import { guaranteeIdentifierSlots } from "./hybrid-merge";


/**
 * Search configuration
 */
export interface HybridSearchConfig {
  /** Weight for vector similarity (0-1, default: 0.7) */
  vectorWeight?: number;
  /** Weight for entity/graph search (0-1, default: 0.3) */
  entityWeight?: number;
  /** Number of vector results to retrieve (default: 20) */
  vectorTopK?: number;
  /** Final number of results to return (default: 10) */
  finalTopK?: number;
  /** RRF constant (default: 60) */
  rrfK?: number;
  /** Enable entity-based search (default: true) */
  enableEntitySearch?: boolean;
  /** @deprecated Graph traversal was removed in 2026-05-13; this field is
   *  inert and accepted only for backwards compat with callers that still
   *  pass it. Will be deleted in a future cleanup. */
  enableGraphTraversal?: boolean;
  /** @deprecated see enableGraphTraversal */
  graphDepth?: number;
  /** Filter by specific group IDs */
  groupIds?: string[];
  /** Filter by specific file IDs */
  fileIds?: string[];
  /** Filter by category */
  categoryFilter?: string;
  /** Organization ID for multi-tenant filtering */
  organizationId?: string;
  /** User ID for filtering */
  userId?: string;
}

/**
 * Chunk data from SurrealDB
 */
export interface ChunkResult {
  id: string;
  document_id: string;
  file_id?: string;
  content: string;
  chunk_index: number;
  metadata?: {
    title?: string;
    category?: string;
    section?: string;
  };
  similarity?: number;
}

/**
 * Hybrid search result
 */
export interface HybridSearchResult {
  /** Chunk ID */
  chunkId: string;
  /** Document ID */
  documentId: string;
  /** File ID */
  fileId?: string;
  /** Chunk content */
  content: string;
  /** Chunk index */
  chunkIndex: number;
  /** Document title */
  documentTitle?: string;
  /** Section name */
  section?: string;
  /** Category */
  category?: string;
  /** Figure asset (multimodal RAG): object key + page when chunkType is "figure". */
  assetKey?: string | null;
  page?: number | null;
  chunkType?: string | null;
  /** For a figure: index of the chunk holding the prose it follows (its anchor). */
  anchorChunkIndex?: number | null;
  /** True for a figure picked by the direct figure search for THIS query (and
   *  not rejected by the vision gate), as opposed to one that merely sits next
   *  to a retrieved passage. */
  figureSelected?: boolean;
  /** Vector similarity score (0-1) */
  vectorScore: number;
  /** Entity/Graph match score (0-1) */
  entityScore: number;
  /** Graph traversal score (0-1) */
  graphScore: number;
  /** Combined RRF score */
  combinedScore: number;
  /** Final ranking position */
  rank: number;
  /** Matched exact identifiers (TC-994) */
  matchedIdentifiers?: string[];
  /** Optional context prefix from ingest-time contextual retrieval. */
  contextualPrefix?: string | null;
  /** rantai-kb only: the app document id the remote document was ingested for. */
  externalRef?: string | null;
  /** Related entities found */
  relatedEntities: Entity[];
  /** True when this chunk was pulled in by neighbor-window expansion (context,
   *  not a ranked hit). */
  isNeighbor?: boolean;
  /** Graph context (relation paths) */
  graphContext?: {
    relationType: string;
    pathLength: number;
  };
  /** Debug information */
  debug?: {
    vectorRank: number;
    entityRank: number;
    graphRank: number;
    rrfContribution: {
      vector: number;
      entity: number;
      graph: number;
    };
  };
}

/**
 * Search statistics
 */
export interface HybridSearchStats {
  /** Total processing time */
  totalTimeMs: number;
  /** Embedding generation time */
  embeddingTimeMs: number;
  /** Vector search time */
  vectorSearchTimeMs: number;
  /** Entity search time */
  entitySearchTimeMs: number;
  /** Graph search time */
  graphSearchTimeMs: number;
  /** Fusion time */
  fusionTimeMs: number;
  /** Number of vector results */
  vectorResults: number;
  /** Number of entity results */
  entityResults: number;
  /** Number of graph results */
  graphResults: number;
  /** Total combined results */
  totalResults: number;
}

const DEFAULT_CONFIG: Required<HybridSearchConfig> = {
  vectorWeight: 0.7,
  entityWeight: 0.15,
  vectorTopK: 20,
  finalTopK: 10,
  rrfK: 60,
  enableEntitySearch: true,
  enableGraphTraversal: false, // inert; see field comment
  graphDepth: 0, // inert; see field comment
  groupIds: [],
  fileIds: [],
  categoryFilter: "",
  organizationId: "",
  userId: "",
};

/**
 * Defaults + caller config, where an explicit `undefined` does NOT override a
 * default. A plain spread let `{ groupIds: undefined }` — what chat passes
 * when no KB group is selected, i.e. "all documents" — replace `[]`, and
 * vector search then threw on `groupIds.length`. The throw was caught and
 * retrieval silently fell back to vector-only, so the default chat path never
 * ran hybrid search at all. Found re-testing QA CHAT-032/034.
 */
export function mergeHybridConfig(config: HybridSearchConfig = {}): Required<HybridSearchConfig> {
  const merged = { ...DEFAULT_CONFIG } as Record<string, unknown>;
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as Required<HybridSearchConfig>;
}

/**
 * Hybrid Search class
 */
export class HybridSearch {
  /** Entity names per document set — see entityNamesFor. */
  private static entityNameCache = new Map<string, { names: string[]; at: number }>();
  private static readonly ENTITY_NAME_TTL_MS = Number(process.env.KB_ENTITY_NAME_CACHE_TTL_MS) || 5 * 60 * 1000;
  private static readonly ENTITY_NAME_CACHE_MAX = 64;

  /** Test seam: drop cached entity names. */
  static resetEntityNameCache(): void {
    HybridSearch.entityNameCache.clear();
  }

  private config: Required<HybridSearchConfig>;
  private dbClient: VectorStore | null = null;

  constructor(config: HybridSearchConfig = {}) {
    this.config = mergeHybridConfig(config);
  }

  /**
   * Initialize database client
   */
  private async getClient(): Promise<VectorStore> {
    if (!this.dbClient) {
      this.dbClient = kb("vectors");
    }
    return this.dbClient;
  }

  /**
   * Perform hybrid search
   */
  async search(
    query: string,
    topK?: number
  ): Promise<{ results: HybridSearchResult[]; stats: HybridSearchStats }> {
    const startTime = Date.now();
    const finalTopK = topK || this.config.finalTopK;

    const stats: HybridSearchStats = {
      totalTimeMs: 0,
      embeddingTimeMs: 0,
      vectorSearchTimeMs: 0,
      entitySearchTimeMs: 0,
      graphSearchTimeMs: 0,
      fusionTimeMs: 0,
      vectorResults: 0,
      entityResults: 0,
      graphResults: 0,
      totalResults: 0,
    };

    // Fail closed: resolve scoped document IDs upfront
    const scopedDocumentIds = await this.resolveScopedDocumentIds();
    if (!scopedDocumentIds || scopedDocumentIds.length === 0) {
      return { results: [], stats };
    }

    // 1. Generate query embedding
    const embeddingStart = Date.now();
    const queryEmbedding = await generateEmbedding(query);
    stats.embeddingTimeMs = Date.now() - embeddingStart;

    // 2. Vector similarity search
    const vectorStart = Date.now();
    const vectorResults = await this.vectorSearch(queryEmbedding, scopedDocumentIds);
    stats.vectorResults = vectorResults.length;
    stats.vectorSearchTimeMs = Date.now() - vectorStart;

    // 3. Entity-based search (if enabled)
    let entityResults: Array<{ chunk: ChunkResult; score: number }> = [];
    if (this.config.enableEntitySearch && vectorResults.length > 0) {
      const entityStart = Date.now();
      entityResults = await this.entitySearch(query, vectorResults);
      stats.entityResults = entityResults.length;
      stats.entitySearchTimeMs = Date.now() - entityStart;
    }

    // 4. Knowledge graph traversal removed 2026-05-13 — the implementation
    // issued `SELECT ->*->entity` which SurrealDB v2 rejects (graph traversal
    // must live in FROM, not SELECT). Add back only if entity relations are
    // actually populated by ingest; refer to surrealdb/client.ts:663 for the
    // working FROM-clause pattern.
    const graphResults: Array<{ chunk: ChunkResult; score: number; graphContext?: { relationType: string; pathLength: number } }> = [];

    // Keyword / BM25 search arm with exact phrase matching (TC-994)
    const exactIdentifiers = extractIdentifierTokens(query);
    let bm25Results: Array<{ chunk: ChunkResult; score: number }> = [];
    if (getRagConfig().hybridBm25Enabled) {
      try {
        const bm25Hits = await bm25Search(query, finalTopK, scopedDocumentIds, { exactPhrases: exactIdentifiers });
        bm25Results = bm25Hits.map((h) => ({
          chunk: {
            id: h.id,
            document_id: h.documentId,
            content: h.content,
            chunk_index: h.chunkIndex ?? 0,
            metadata: {
              ...(h.metadata && typeof h.metadata === "object" ? h.metadata : {}),
              matchedIdentifiers: h.matchedIdentifiers,
            },
          } as ChunkResult,
          score: h.score,
        }));
      } catch {
        // BM25 arm failure is non-fatal
      }
    }

    // 5. Reciprocal Rank Fusion
    const fusionStart = Date.now();
    const fusedResults = this.reciprocalRankFusion(
      vectorResults,
      entityResults,
      graphResults,
      finalTopK,
      bm25Results,
      exactIdentifiers
    );
    stats.fusionTimeMs = Date.now() - fusionStart;

    // 6. Enrich with related entities
    const enrichedResults = await this.enrichWithEntities(fusedResults);

    stats.totalResults = enrichedResults.length;
    stats.totalTimeMs = Date.now() - startTime;

    return { results: enrichedResults, stats };
  }

  /**
   * Vector similarity search using SurrealDB
   */
  private async vectorSearch(
    queryEmbedding: number[],
    scopedDocumentIds: string[]
  ): Promise<Array<{ chunk: ChunkResult; score: number }>> {
    try {
      const client = await this.getClient();
      if (scopedDocumentIds.length === 0) {
        return [];
      }

      // Build WHERE conditions
      const conditions: string[] = [];
      const vars: Record<string, unknown> = {
        embedding: queryEmbedding,
        limit: this.config.vectorTopK,
      };

      if (this.config.userId) {
        conditions.push("user_id = $userId");
        vars.userId = this.config.userId;
      }

      if (this.config.fileIds.length > 0) {
        conditions.push("file_id IN $fileIds");
        vars.fileIds = this.config.fileIds;
      }

      if (Array.isArray(scopedDocumentIds)) {
        conditions.push("document_id IN $documentIds");
        vars.documentIds = scopedDocumentIds;
      }

      const whereClause = conditions.length > 0 ? conditions.join(" AND ") : "true";

      // Default: full-scan cosine over `document_chunk`. Historically the MTREE
      // KNN operator measured WORSE on the 4096-dim corpus (MTREE degenerates in
      // high dimensions), so full scan was the lesser evil. With a smaller
      // embedding (KB_EMBEDDING_DIM=1024) an HNSW index makes the KNN operator a
      // big win, so it's opt-in via KB_VECTOR_KNN=true. Only taken when the query
      // is UNSCOPED (no user/file/document filters): the operator returns the
      // global K nearest by index, which can't honor an extra WHERE filter, so
      // any scoped (multi-tenant) query stays on the proven full scan.
      // OMIT embedding: the vector is needed for the similarity computation but
      // never read from the result — ChunkResult has no embedding field. Without
      // the OMIT every candidate row ships its full vector back (4096 floats by
      // default), which is hundreds of KB per query serialised, transferred and
      // parsed only to be discarded.
      //
      // 2026-11-19: that last paragraph stopped being true for SCOPED queries.
      // The KNN operator takes the GLOBAL k nearest and post-filters; with a
      // narrow scope (a chat scoped to one mapel → 1–3 documents) essentially
      // nothing survives, `chunks.length === 0`, and every such request fell
      // through to the full scan below — which, when the planner has no
      // document index to drive `document_id IN …`, iterates every chunk in the
      // table and computes cosine on each (measured on a 120k-chunk SurrealDB
      // 2.6.5: the UGM box grew ~5 GiB and answered in ~77 s per request, and
      // under a concurrent ingest the same scan OOM-killed the server for ~49s).
      // Narrow scopes now resolve their chunk ids through `document_id_idx` first
      // and compute cosine over exactly those records (identical results to the
      // full scan — exact cosine over the same candidate set — at a cost
      // proportional to the scope, not the table). Scopes wider than
      // KB_SCOPED_SCAN_MAX_CHUNKS chunks keep today's KNN/full-scan behaviour.
      const fullScanSql = `
        SELECT *, vector::similarity::cosine(embedding, $embedding) AS similarity OMIT embedding
        FROM document_chunk
        WHERE ${whereClause}
        ORDER BY similarity DESC
        LIMIT $limit;
      `;

      const knnEnabled = process.env.KB_VECTOR_KNN === "true";
      const scoped = conditions.length > 0;
      const limit = Math.max(1, Math.min(2000, Math.trunc(Number(this.config.vectorTopK) || 20)));

      // Today's behaviour, verbatim: the KNN operator (when enabled) with the
      // full scan as its fallback. Still used for the UNSCOPED query (no
      // tenancy filter to honor, the index can answer directly, memory flat)
      // and for scopes over the cap.
      const knnOrFullScan = async (): Promise<{
        chunks: Array<ChunkResult & { similarity: number }>;
        path: "knn" | "fullscan";
      }> => {
        if (knnEnabled) {
          // When a scope filter is present, over-fetch index candidates so enough
          // survive the post-filter; unscoped just fetches `limit`. K and ef are
          // validated integers, safe to inline (the operator needs literals).
          const k = scoped ? Math.min(2000, Math.max(limit * 5, 100)) : limit;
          const ef = Math.max(64, k * 2);
          const filter = scoped ? ` AND ${whereClause}` : "";
          // The index is named explicitly. Once `document_id_idx` exists, the
          // planner serves a scoped query from it instead of the vector index,
          // and the KNN operator then answers OK with zero rows — slowly — so
          // every search falls through to the full scan below.
          const knnSql = `
          SELECT *, vector::similarity::cosine(embedding, $embedding) AS similarity OMIT embedding
          FROM document_chunk
          WITH INDEX embedding_idx
          WHERE embedding <|${k},${ef}|> $embedding${filter}
          ORDER BY similarity DESC
          LIMIT $limit;
        `;
          try {
            const r = await client.query<ChunkResult & { similarity: number }>(knnSql, vars);
            const chunks = r[0]?.result || [];
            if (chunks.length > 0) return { chunks, path: "knn" };
          } catch (err) {
            console.warn(
              `[Hybrid] KNN operator failed, falling back to full scan: ${(err as Error).message.slice(0, 120)}`
            );
          }
          // An exception is NOT the only failure mode, and it is not even the
          // common one. `<|k,ef|>` is the HNSW form: against an MTREE index — which
          // is what rag/store/schema.surql still defines — or against no vector
          // index at all, SurrealDB answers `status: "OK"` with ZERO rows rather
          // than erroring. The catch above therefore never fires, and enabling
          // KB_VECTOR_KNN on a stock schema silently turns vector retrieval off:
          // answers come back sourceless with nothing in the logs.
          //
          // So treat empty as "the index could not serve this" and re-run the
          // scan. When the corpus really is empty the scan returns empty too, at
          // the cost of one cheap query.
          const r = await client.query<ChunkResult & { similarity: number }>(fullScanSql, vars);
          return { chunks: r[0]?.result || [], path: "fullscan" };
        }
        const r = await client.query<ChunkResult & { similarity: number }>(fullScanSql, vars);
        return { chunks: r[0]?.result || [], path: "fullscan" };
      };

      let chunks: Array<ChunkResult & { similarity: number }> = [];
      let path: "knn" | "scoped-ids" | "fullscan";
      let resolvedChunks = -1;
      const startMs = Date.now();

      if (!scoped) {
        ({ chunks, path } = await knnOrFullScan());
      } else {
        // Narrow-scope fast path: resolve the scope's chunk ids through
        // document_id_idx (LIMIT cap+1 bounds the work for any scope, huge or
        // tiny), then cosine over exactly those records.
        const cap = this.scopedChunkIdCap();
        const ids = cap > 0 ? await this.resolveScopedChunkIds(client, whereClause, vars, cap) : null;
        if (ids === null) {
          // Resolution failed — keep today's behaviour, whatever it does.
          ({ chunks, path } = await knnOrFullScan());
        } else if (ids.length === 0) {
          // The scope has no chunks; the full scan would return nothing either.
          // Skip it (that scan is exactly what this fix exists to avoid).
          resolvedChunks = 0;
          path = "scoped-ids";
        } else if (ids.length > cap) {
          // Over the cap: today's behaviour (KNN attempt, full scan fallback).
          resolvedChunks = ids.length;
          ({ chunks, path } = await knnOrFullScan());
        } else {
          resolvedChunks = ids.length;
          chunks = await this.scoreChunkIds(client, ids, vars);
          path = "scoped-ids";
        }
      }

      if (scoped) {
        console.log(
          `[Hybrid] scoped vector: docs=${scopedDocumentIds.length} chunks=${resolvedChunks} ms=${Date.now() - startMs} path=${path}`
        );
      }

      return chunks.map((chunk) => ({
        chunk: {
          id: chunk.id,
          document_id: chunk.document_id,
          file_id: chunk.file_id,
          content: chunk.content,
          chunk_index: chunk.chunk_index,
          metadata: chunk.metadata,
        },
        score: chunk.similarity || 0,
      }));
    } catch (error) {
      console.error("[HybridSearch] Vector search failed:", error);
      return [];
    }
  }

  /**
   * Cap for the scoped-ids vector path, in chunk ids resolved per search.
   *
   * A scope wider than this keeps today's KNN/full-scan behaviour (at that
   * width the KNN post-filter finds survivors anyway, so the scan fallback is
   * not the incident path). `KB_SCOPED_SCAN_MAX_CHUNKS=0` is a kill-switch
   * that routes every scoped query back to today's behaviour.
   *
   * Default 5000: measured on SurrealDB 2.6.5 (120k chunks, 1024-d) — the
   * scoped-ids path resolves+scores 300 chunks in ~10–30 ms and stays under
   * ~100 ms up to ~5k chunks (well inside a chat turn's budget), while the
   * full-scan fallback it replaces costs seconds and GiB whenever the planner
   * has no document index to drive. 5000 chunks ≈ 16 documents at the
   * production density of ~300 chunks/doc, comfortably above the 1–3-document
   * subject scopes that triggered the incident.
   */
  private scopedChunkIdCap(): number {
    const raw = process.env.KB_SCOPED_SCAN_MAX_CHUNKS;
    if (raw !== undefined && raw.trim() !== "") {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
    }
    return 5000;
  }

  /**
   * Resolve the chunk ids of a scope through `document_id_idx`, carrying every
   * tenancy filter of the search (document/user/file) so the id set is exactly
   * the full scan's candidate set. `LIMIT cap+1` bounds the work for ANY
   * scope: SurrealDB stops the index iteration at the LIMIT, and
   * `length === cap+1` is the over-cap signal — an org-wide scope costs one
   * capped index walk, not a 150k-id round trip.
   *
   * Returns null when the resolution query itself fails (the caller then
   * keeps today's behaviour — a broken resolution must not change results),
   * and [] when the scope resolves to no chunks (the caller returns empty
   * without another query; fail closed).
   */
  private async resolveScopedChunkIds(
    client: VectorStore,
    whereClause: string,
    vars: Record<string, unknown>,
    cap: number,
  ): Promise<unknown[] | null> {
    const resolveVars: Record<string, unknown> = { documentIds: vars.documentIds, cap: cap + 1 };
    if (vars.userId !== undefined) resolveVars.userId = vars.userId;
    if (vars.fileIds !== undefined) resolveVars.fileIds = vars.fileIds;
    try {
      const r = await client.query<unknown>(
        `SELECT VALUE id FROM document_chunk WHERE ${whereClause} LIMIT $cap;`,
        resolveVars
      );
      return r[0]?.result ?? [];
    } catch (err) {
      console.warn(
        `[Hybrid] scoped id resolution failed, falling back to the KNN/full-scan path: ${(err as Error).message?.slice(0, 120)}`
      );
      return null;
    }
  }

  /**
   * Exact cosine over a resolved id set: `FROM $ids` dereferences each record
   * id directly (the planner reports "Iterate Thing" — a point lookup per id,
   * independent of any index existing), so a narrow scope never depends on
   * the table being index-driven. Identical in content and order to the full
   * scan over the same scope: same candidate set, same
   * vector::similarity::cosine, same ORDER BY … DESC LIMIT.
   */
  private async scoreChunkIds(
    client: VectorStore,
    ids: unknown[],
    vars: Record<string, unknown>,
  ): Promise<Array<ChunkResult & { similarity: number }>> {
    const r = await client.query<ChunkResult & { similarity: number }>(
      `
        SELECT *, vector::similarity::cosine(embedding, $embedding) AS similarity OMIT embedding
        FROM $ids
        ORDER BY similarity DESC
        LIMIT $limit;
      `,
      { embedding: vars.embedding, limit: vars.limit, ids }
    );
    return r[0]?.result || [];
  }

  private async resolveScopedDocumentIds(): Promise<string[]> {
    const hasOrg = Boolean(this.config.organizationId);
    const hasGroups = Boolean(this.config.groupIds && this.config.groupIds.length > 0);

    // Fail closed: if neither organizationId nor groupIds is available -> no results
    if (!hasOrg && !hasGroups) {
      return [];
    }

    return kb("documents").findAliveIdsByFilter({
      organizationId: hasOrg ? this.config.organizationId : undefined,
      category: this.config.categoryFilter || undefined,
      groupIds: hasGroups ? this.config.groupIds : undefined,
    });
  }

  /**
   * Entity-based search
   * Find chunks that share entities mentioned in the query or top vector results
   */
  /**
   * Entity names for a set of documents, cached.
   *
   * The name list only changes when a document is ingested, but the entity arm
   * consults it on every chat turn. Caching turns a 2000-row fetch per turn
   * into one fetch per document set per TTL window.
   *
   * The query filters on `document_id` alone. It used to read
   * `document_id IN $fileIds OR file_id IN $fileIds`, but `file_id` is not a
   * field on the SCHEMAFULL `entity` table (see rag/store/schema.surql), so the
   * second half could never match — while the OR was enough to stop SurrealDB
   * using `entity_document_id_idx`, turning a lookup into a scan.
   */
  private async entityNamesFor(
    fileIds: string[],
    client: { query: <T>(sql: string, vars?: Record<string, unknown>) => Promise<Array<{ result?: T[] }>> },
  ): Promise<string[]> {
    const key = [...fileIds].sort().join("|");
    const hit = HybridSearch.entityNameCache.get(key);
    if (hit && Date.now() - hit.at < HybridSearch.ENTITY_NAME_TTL_MS) return hit.names;

    const entityResult = await client.query<{ name: string }>(
      `SELECT name FROM entity WHERE document_id IN $fileIds LIMIT 2000;`,
      { fileIds },
    );
    const names = (entityResult[0]?.result || [])
      .map((e) => e.name?.toLowerCase())
      .filter((n): n is string => Boolean(n));

    // Bounded: a busy instance serves a handful of knowledge bases, and a stale
    // entry costs at most one TTL window of missing entity hits.
    if (HybridSearch.entityNameCache.size >= HybridSearch.ENTITY_NAME_CACHE_MAX) {
      const oldest = HybridSearch.entityNameCache.keys().next().value
      if (oldest !== undefined) HybridSearch.entityNameCache.delete(oldest)
    }
    HybridSearch.entityNameCache.set(key, { names, at: Date.now() });
    return names;
  }

  private async entitySearch(
    query: string,
    vectorResults: Array<{ chunk: ChunkResult; score: number }>
  ): Promise<Array<{ chunk: ChunkResult; score: number }>> {
    try {
      const client = await this.getClient();

      // Get file IDs from top vector results
      const topFileIds = vectorResults
        .slice(0, 5)
        .map((r) => r.chunk.file_id || r.chunk.document_id)
        .filter((id, index, arr) => arr.indexOf(id) === index);

      if (topFileIds.length === 0) return [];

      // Pull the candidate entities of the top documents so we can test which
      // ones the query actually names. The old `ORDER BY confidence DESC LIMIT
      // 20` fetched an arbitrary 20 of the (often hundreds of) equally-confident
      // entities, so the entity the user asked about was almost never among them
      // — e.g. "Raja Mulawarman" sits at rank ~440/577, far past 20, and entity/
      // graph search silently returned nothing. Fetch a generous slice (entity
      // rows are tiny) and let the name-match below pick the relevant ones.
      //
      // Cached per document set: entity names change only at ingest, but this
      // arm runs on EVERY chat turn, and the vast majority of turns name no
      // entity at all — so the fetch was paid in full and the result thrown
      // away. A 34-minute soak at 15 VUs measured p95 10.3s against a 1-VU
      // baseline of 5.0s; this is one of the repeated costs behind that.
      const entityNames = await this.entityNamesFor(topFileIds, client);

      if (entityNames.length === 0) return [];

      // Check if query mentions any of these entities
      const queryLower = query.toLowerCase();
      const matchedEntities = entityNames.filter((name) =>
        queryLower.includes(name)
      );

      if (matchedEntities.length === 0) return [];

      // Find chunks from documents that contain matched entities
      // `file_id` is not a field on document_chunk (see rag/store/schema.surql),
      // so the OR half could never match — it only stopped document_id_idx being
      // used. And the embedding is dead weight here, as above.
      const chunkSql = `
        SELECT * OMIT embedding
        FROM document_chunk
        WHERE document_id IN $fileIds
        LIMIT $limit;
      `;

      const chunkResult = await client.query<ChunkResult>(chunkSql, {
        fileIds: topFileIds,
        limit: this.config.vectorTopK,
      });

      const chunks = chunkResult[0]?.result || [];

      // Score based on entity matches in chunk content
      return chunks
        .map((chunk) => {
          const chunkLower = chunk.content.toLowerCase();
          const matchCount = matchedEntities.filter((name) =>
            chunkLower.includes(name)
          ).length;

          return {
            chunk,
            score: matchCount > 0 ? matchCount / matchedEntities.length : 0,
          };
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score);
    } catch (error) {
      console.error("[HybridSearch] Entity search failed:", error);
      return [];
    }
  }

  /**
   * Reciprocal Rank Fusion (RRF)
   * Combines multiple ranked lists into a single ranking
   * Formula: score(d) = sum(weight * 1 / (k + rank(d)))
   */
  private reciprocalRankFusion(
    vectorResults: Array<{ chunk: ChunkResult; score: number }>,
    entityResults: Array<{ chunk: ChunkResult; score: number }>,
    graphResults: Array<{ chunk: ChunkResult; score: number; graphContext?: { relationType: string; pathLength: number } }>,
    topK: number,
    bm25Results?: Array<{ chunk: ChunkResult; score: number }>,
    exactIdentifiers?: string[]
  ): HybridSearchResult[] {
    const k = this.config.rrfK;
    const graphWeight = 1 - this.config.vectorWeight - this.config.entityWeight;

    const scoreMap = new Map<
      string,
      {
        chunk: ChunkResult;
        vectorRank: number;
        vectorScore: number;
        entityRank: number;
        entityScore: number;
        bm25Rank?: number;
        bm25Score?: number;
        graphRank: number;
        graphScore: number;
        graphContext?: { relationType: string; pathLength: number };
      }
    >();

    // Add vector results
    for (let i = 0; i < vectorResults.length; i++) {
      const result = vectorResults[i];
      const chunkId = result.chunk.id;

      scoreMap.set(chunkId, {
        chunk: result.chunk,
        vectorRank: i + 1,
        vectorScore: result.score,
        entityRank: 0,
        entityScore: 0,
        graphRank: 0,
        graphScore: 0,
      });
    }

    // Add entity results
    for (let i = 0; i < entityResults.length; i++) {
      const result = entityResults[i];
      const chunkId = result.chunk.id;

      if (scoreMap.has(chunkId)) {
        const existing = scoreMap.get(chunkId)!;
        existing.entityRank = i + 1;
        existing.entityScore = result.score;
      } else {
        scoreMap.set(chunkId, {
          chunk: result.chunk,
          vectorRank: 0,
          vectorScore: 0,
          entityRank: i + 1,
          entityScore: result.score,
          graphRank: 0,
          graphScore: 0,
        });
      }
    }

    // Add graph results
    for (let i = 0; i < graphResults.length; i++) {
      const result = graphResults[i];
      const chunkId = result.chunk.id;

      if (scoreMap.has(chunkId)) {
        const existing = scoreMap.get(chunkId)!;
        existing.graphRank = i + 1;
        existing.graphScore = result.score;
        existing.graphContext = result.graphContext;
      } else {
        scoreMap.set(chunkId, {
          chunk: result.chunk,
          vectorRank: 0,
          vectorScore: 0,
          entityRank: 0,
          entityScore: 0,
          graphRank: i + 1,
          graphScore: result.score,
          graphContext: result.graphContext,
        });
      }
    }

    // Add BM25 results
    if (bm25Results) {
      for (let i = 0; i < bm25Results.length; i++) {
        const result = bm25Results[i];
        const chunkId = result.chunk.id;
        if (scoreMap.has(chunkId)) {
          const existing = scoreMap.get(chunkId)!;
          existing.bm25Rank = i + 1;
          existing.bm25Score = result.score;
          const m = (result.chunk.metadata as any)?.matchedIdentifiers;
          if (m && Array.isArray(m)) {
            const cur = (existing.chunk.metadata as any)?.matchedIdentifiers || [];
            (existing.chunk.metadata as any) = {
              ...((existing.chunk.metadata as any) || {}),
              matchedIdentifiers: Array.from(new Set([...cur, ...m])),
            };
          }
        } else {
          scoreMap.set(chunkId, {
            chunk: result.chunk,
            vectorRank: 0,
            vectorScore: 0,
            entityRank: 0,
            entityScore: 0,
            bm25Rank: i + 1,
            bm25Score: result.score,
            graphRank: 0,
            graphScore: 0,
          });
        }
      }
    }

    // Calculate RRF scores
    const results: HybridSearchResult[] = [];

    for (const data of Array.from(scoreMap.values())) {
      const vectorRRF = data.vectorRank > 0 ? 1 / (k + data.vectorRank) : 0;
      const entityRRF = data.entityRank > 0 ? 1 / (k + data.entityRank) : 0;
      const graphRRF = data.graphRank > 0 ? 1 / (k + data.graphRank) : 0;
      const bm25RRF = (data.bm25Rank || 0) > 0 ? 1 / (k + data.bm25Rank!) : 0;

      const combinedScore =
        this.config.vectorWeight * vectorRRF +
        this.config.entityWeight * entityRRF +
        graphWeight * graphRRF +
        (bm25Results && bm25Results.length > 0 ? bm25RRF : 0);

      // metadata is written at ingest as { documentTitle, category, subcategory,
      // section, chunkIndex, contextualPrefix } (see chunker.ts:8-16). Earlier
      // code read `.title` which is not the field name → "[Document]" placeholder
      // leaked into every citation.
      const meta = data.chunk.metadata as
        | { documentTitle?: string; section?: string; category?: string; title?: string; assetKey?: string; page?: number; chunkType?: string }
        | undefined
      // contextual_prefix is a top-level SurrealDB column (see schema.surql:22),
      // not in `metadata`. Surface it via a separate cast.
      const chunkRecord = data.chunk as unknown as { contextual_prefix?: string | null }
      results.push({
        chunkId: data.chunk.id,
        documentId: data.chunk.document_id,
        fileId: data.chunk.file_id,
        content: data.chunk.content,
        chunkIndex: data.chunk.chunk_index,
        documentTitle: meta?.documentTitle ?? meta?.title,
        section: meta?.section,
        category: meta?.category,
        assetKey: meta?.assetKey ?? null,
        page: meta?.page ?? null,
        chunkType: meta?.chunkType ?? null,
        vectorScore: data.vectorScore,
        entityScore: data.entityScore,
        graphScore: data.graphScore,
        combinedScore,
        matchedIdentifiers: (data.chunk.metadata as any)?.matchedIdentifiers,
        rank: 0, // Will be set after sorting
        contextualPrefix: chunkRecord.contextual_prefix ?? null,
        relatedEntities: [], // Will be enriched later
        graphContext: data.graphContext,
        debug: {
          vectorRank: data.vectorRank,
          entityRank: data.entityRank,
          graphRank: data.graphRank,
          rrfContribution: {
            vector: vectorRRF,
            entity: entityRRF,
            graph: graphRRF,
          },
        },
      });
    }

    // Sort by combined score and assign ranks
    results.sort((a, b) => b.combinedScore - a.combinedScore);

    for (let i = 0; i < results.length; i++) {
      results[i].rank = i + 1;
    }

    if (exactIdentifiers && exactIdentifiers.length > 0) {
      return guaranteeIdentifierSlots(
        results,
        exactIdentifiers,
        topK,
        (item) => item.matchedIdentifiers || (item.chunkIndex !== undefined && (item as any).chunk?.metadata?.matchedIdentifiers) || []
      );
    }

    return results.slice(0, topK);
  }

  /**
   * Enrich results with related entities
   */
  private async enrichWithEntities(
    results: HybridSearchResult[]
  ): Promise<HybridSearchResult[]> {
    // Nothing to attach when the entity arm is off: on a corpus with no entity
    // graph these lookups cost a round trip each and always return nothing.
    if (!this.config.enableEntitySearch || results.length === 0) return results;
    try {
      const client = await this.getClient();

      // One lookup per distinct document, in parallel. Results from the same
      // document share its entities, so asking per result repeated the same
      // query many times over. `entity` has no `file_id` field; a clause on it
      // could never match and kept the document index from being used.
      const docIds = [...new Set(results.map((r) => r.documentId))];
      const sql = `
        SELECT *
        FROM entity
        WHERE document_id = $docId
        ORDER BY confidence DESC
        LIMIT 5;
      `;
      const byDoc = new Map<string, Entity[]>();
      await Promise.all(
        docIds.map(async (docId) => {
          const entityResult = await client.query<Entity>(sql, { docId });
          byDoc.set(docId, entityResult[0]?.result || []);
        })
      );
      for (const result of results) {
        result.relatedEntities = byDoc.get(result.documentId) ?? [];
      }
    } catch (error) {
      console.error("[HybridSearch] Failed to enrich with entities:", error);
    }

    return results;
  }

  /**
   * Update search configuration
   */
  updateConfig(config: Partial<HybridSearchConfig>): void {
    this.config = { ...this.config, ...config };
  }
}

/**
 * Create hybrid search instance
 */
export function createHybridSearch(
  config?: HybridSearchConfig
): HybridSearch {
  return new HybridSearch(config);
}

/**
 * Quick hybrid search function
 */
export async function hybridSearch(
  query: string,
  options?: HybridSearchConfig & { topK?: number }
): Promise<{ results: HybridSearchResult[]; stats: HybridSearchStats }> {
  const { topK, ...config } = options || {};
  const search = new HybridSearch(config);
  return search.search(query, topK);
}

/**
 * Neighbor-window expansion (auto-merge / sentence-window retrieval).
 *
 * Given the ranked anchor chunks, fetch the ±`window` adjacent chunks (same
 * document, by chunk_index) so a retrieved table/figure travels together with
 * the paragraphs that explain it — and a retrieved explanation pulls in the
 * table it refers to. Neighbors carry zero relevance score (they are context,
 * not hits) and fold into their anchor's Source card because they share
 * document+section, so they add grounding without inflating citation numbers.
 *
 * Returns only the NEW neighbor chunks (anchors and duplicates removed).
 */
export async function fetchNeighborChunks(
  anchors: Array<{ documentId: string; chunkIndex: number; chunkId: string }>,
  window: number,
): Promise<HybridSearchResult[]> {
  if (!anchors.length || window <= 0) return [];

  // Wanted (docId → set of neighbor indices), excluding the anchor index itself.
  const wantByDoc = new Map<string, Set<number>>();
  for (const a of anchors) {
    let set = wantByDoc.get(a.documentId);
    if (!set) {
      set = new Set<number>();
      wantByDoc.set(a.documentId, set);
    }
    for (let d = -window; d <= window; d++) {
      if (d === 0) continue;
      const i = a.chunkIndex + d;
      if (i >= 0) set.add(i);
    }
  }
  const docIds = [...wantByDoc.keys()];
  const allIndices = [...new Set([...wantByDoc.values()].flatMap((s) => [...s]))];
  if (!docIds.length || !allIndices.length) return [];

  const client = kb("vectors");
  // Over-fetch the (docIds × indices) cross-product, then keep only the exact
  // (doc, index) pairs we asked for. Anchor counts are small, so this is cheap.
  const res = await client.query<ChunkResult & { contextual_prefix?: string | null }>(
    `SELECT id, document_id, file_id, content, chunk_index, metadata, contextual_prefix
     FROM document_chunk
     WHERE document_id IN $docIds AND chunk_index IN $indices`,
    { docIds, indices: allIndices },
  );
  const rows = res[0]?.result || [];
  if (!rows.length) return [];

  const anchorIds = new Set(anchors.map((a) => String(a.chunkId)));
  const seen = new Set<string>();
  const out: HybridSearchResult[] = [];
  for (const row of rows) {
    if (!wantByDoc.get(row.document_id)?.has(row.chunk_index)) continue; // drop cross-product noise
    const rid = String(row.id);
    if (anchorIds.has(rid) || seen.has(rid)) continue; // never duplicate an anchor
    seen.add(rid);
    const meta = row.metadata as
      | { documentTitle?: string; section?: string; category?: string; title?: string; assetKey?: string; page?: number; chunkType?: string }
      | undefined;
    out.push({
      chunkId: row.id,
      documentId: row.document_id,
      fileId: row.file_id,
      content: row.content,
      chunkIndex: row.chunk_index,
      documentTitle: meta?.documentTitle ?? meta?.title,
      section: meta?.section,
      category: meta?.category,
      assetKey: meta?.assetKey ?? null,
      page: meta?.page ?? null,
      chunkType: meta?.chunkType ?? null,
      vectorScore: 0,
      entityScore: 0,
      graphScore: 0,
      combinedScore: 0,
      rank: Number.MAX_SAFE_INTEGER,
      contextualPrefix: row.contextual_prefix ?? null,
      relatedEntities: [],
      isNeighbor: true,
    });
  }
  return out;
}

// ── Figure co-retrieval (multimodal linking) ──────────────────────────────
// Figures are stored as separate low-text chunks (just a caption) appended at
// the END of a document's chunk_index. On a specific query the rich text chunks
// out-rank them and neighbor-window can't reach them (they aren't adjacent to
// their subject text, and Mistral gives text chunks no page to join on). So a
// figure that's exactly about the asked topic never surfaces. This pulls in
// figures whose printed caption matches the query (or the already-retrieved
// text), so a figure travels with its subject.

const FIG_CAPTION_STOPWORDS = new Set([
  "yang", "untuk", "pada", "dan", "dengan", "dari", "atau", "adalah", "dalam",
  "serta", "oleh", "hal", "ini", "itu", "para", "kepada", "gambar", "tabel",
  "raja", "dewa", "kitab", "hari", "suci",
]);

function figCaptionMeaningful(caption: string): boolean {
  return /^\s*(gambar|tabel|grafik|diagram|foto|bagan|ilustrasi|peta)\b/i.test(caption);
}

function figCaptionKeywords(caption: string): string[] {
  const body = caption
    .replace(/^\s*(gambar|tabel|grafik|diagram|foto|bagan|ilustrasi|peta)\.?\s*[\d.]*/i, "")
    .trim();
  return body
    .split(/[^A-Za-zÀ-ÿ]+/)
    .filter((w) => w.length >= 4 && !FIG_CAPTION_STOPWORDS.has(w.toLowerCase()));
}

/**
 * Fetch meaningful figures from `docIds` whose caption keyword appears in the
 * query or in the already-retrieved text, excluding figures already present.
 * Returned as zero-score results so they surface as sources without displacing
 * ranked hits. Capped at `limit`.
 */
export async function fetchMatchingFigures(
  docIds: string[],
  query: string,
  retrievedText: string,
  alreadyPresent: Set<string>,
  limit: number,
  /** `${documentId}::${chunkIndex}` for every text chunk actually retrieved.
   *
   *  A figure whose ANCHOR chunk is in this set belongs to a passage the
   *  retriever already chose, which is a far stronger signal than caption
   *  overlap — and it is the only signal available for the 19-34% of curriculum
   *  figures that carry no printed caption at all. Optional: documents ingested
   *  before anchors existed simply have none, and keep the caption path. */
  anchoredChunkKeys?: Set<string>,
): Promise<HybridSearchResult[]> {
  if (!docIds.length || limit <= 0) return [];
  const q = query.toLowerCase();
  const text = retrievedText.toLowerCase();

  const client = kb("vectors");
  const res = await client.query<ChunkResult & { contextual_prefix?: string | null }>(
    `SELECT id, document_id, file_id, content, chunk_index, metadata, contextual_prefix
     FROM document_chunk
     WHERE document_id IN $docIds AND metadata.chunkType = 'figure'`,
    { docIds },
  );
  const rows = res[0]?.result || [];
  if (!rows.length) return [];

  const docs = await kb("documents").findAliveMetaByIds([
    ...new Set(rows.map((r) => r.document_id)),
  ]);
  const titleById = new Map(docs.map((d) => [d.id, d.title]));

  // Score each meaningful figure: a caption keyword in the QUERY (2) beats one
  // only in the retrieved text (1). Dedup by normalized caption so duplicate
  // crops don't stack. Then take the top-scoring `limit`.
  type Scored = { score: number; row: (typeof rows)[number]; caption: string; assetKey: string };
  const scored: Scored[] = [];
  const seenCaption = new Set<string>();
  for (const row of rows) {
    if (alreadyPresent.has(String(row.id))) continue;
    const meta = row.metadata as
      | { section?: string; assetKey?: string; anchorChunkIndex?: number }
      | undefined;
    const caption = (meta?.section ?? row.content ?? "").replace(/^\[[^\]]*\]\s*/, "").trim();
    const assetKey = meta?.assetKey ?? null;
    if (!assetKey) continue;

    // Anchored figures are admitted BEFORE the caption checks, deliberately.
    // `figCaptionMeaningful` and the keyword extraction both require a printed
    // caption, which is exactly what a third of curriculum figures do not have —
    // gating the anchor behind them would reinstate the blindness this change
    // exists to remove.
    const anchored =
      typeof meta?.anchorChunkIndex === "number" &&
      anchoredChunkKeys?.has(`${row.document_id}::${meta.anchorChunkIndex}`);

    const capKey = caption.toLowerCase();
    if (seenCaption.has(capKey)) continue;

    let score = 0;
    if (anchored) {
      score = 3;
    } else {
      if (!figCaptionMeaningful(caption)) continue;
      const kws = figCaptionKeywords(caption).map((k) => k.toLowerCase());
      if (!kws.length) continue;
      score = kws.some((kw) => q.includes(kw)) ? 2 : kws.some((kw) => text.includes(kw)) ? 1 : 0;
      if (score === 0) continue;
    }
    if (capKey) seenCaption.add(capKey);
    scored.push({ score, row, caption, assetKey });
  }
  scored.sort((a, b) => b.score - a.score);

  // Relevance gate: keyword overlap alone (esp. a caption keyword that only
  // appears in the retrieved TEXT, score=1) surfaces off-topic pictures, because
  // figure captions are thin and borrow their page's prose. Rerank the keyword
  // candidates against the QUERY itself and keep only those the reranker scores
  // above KB_FIGURE_MIN_RERANK. Env-tunable without a rebuild; the per-query
  // scores AND how many survived are logged, so the floor can be judged from
  // real traffic rather than assumed.
  let final: Scored[] = scored;
  const reranker = getDefaultReranker();
  const rule = admissionRule();
  // Admission is now RELATIVE to the best score of this query by default; see
  // figure-admission.ts for the measurements that forced that change. The
  // history below is kept because it explains why an absolute floor of any
  // value is the wrong instrument, not merely why 0.2 was the wrong number.
  //
  // The 0.2 came with a note claiming bge-reranker-v2-m3 scores relevant figures
  // 0.5–0.8 and off-topic ones ~0.00002. That is what it does on the DESCRIPTIONS
  // the benchmark ranks. Production ranks the printed CAPTION — twenty-odd
  // characters, often truncated — and the whole score distribution collapses:
  // measured on a live UGM question about the digestive system, the correct
  // figure ("Gambar 1.15 Posisi usus") scored 0.016 and everything else fell
  // below that. At 0.2 the floor discarded EVERY candidate on every query.
  //
  // That is how production reached 0.028 precision against human annotation: not
  // by choosing wrong figures, but by almost never emitting one — and it starved
  // the VLM gate below, which never ran a single time in production until this
  // was found by watching one real chat.
  //
  // The floor predates that gate, when it was the only thing standing between a
  // keyword match and a student. The gate now looks at the actual image and is
  // far better at the same job, so admitting more here and letting it decide is
  // strictly the better division of labour. Override via KB_FIGURE_MIN_RERANK
  // (which also restores the old absolute-floor semantics wholesale).
  if (reranker && scored.length > 0) {
    try {
      const ranked = await reranker.rerank(
        query,
        scored.map((s, i) => ({
          id: String(s.row.id),
          text: s.caption,
          originalRank: i,
          originalScore: s.score,
        })),
        scored.length,
      );
      const byId = new Map(scored.map((s) => [String(s.row.id), s]));
      const rr = ranked
        .map((r) => {
          const s = byId.get(r.id);
          return s ? { s, score: r.score } : null;
        })
        .filter((x): x is { s: Scored; score: number } => x !== null);
      const admitted = admit(
        rr.map((x) => ({ item: x.s, score: x.score })),
        rule,
      );
      // Log the rule that actually ran, not the env var that was read: the
      // previous version printed "floor=off" while 0.2 was silently in force,
      // and that mismatch hid the starved gate for weeks.
      console.log(
        `[RAG] figure admission (${describeRule(rule)}, kept ${admitted.length}/${rr.length}): [${rr
          .map((x) => `${x.score.toFixed(3)}:${x.s.caption.slice(0, 22)}`)
          .join(" | ")}]`,
      );
      final = admitted.map((x) => x.item);
    } catch (err) {
      console.warn(`[RAG] figure rerank failed (non-fatal): ${(err as Error).message?.slice(0, 100)}`);
    }
  }

  // Sight. Everything above this line reasons about a figure from a caption
  // written before anyone knew the question, which is why the shipped selector
  // is right 2.8% of the time against human annotation. A vision model that
  // actually looks at the crop takes that to 54.2%, and the ordering above is
  // what makes it affordable: only the top few are ever judged.
  //
  // Deliberately last. The gate can only REMOVE figures, so if it is off,
  // misconfigured, slow, or broken, this function behaves exactly as it did
  // before — the worst case is the old output, never a worse one.
  const gateCfg = gateConfig();
  if (gateCfg && final.length) {
    try {
      const kept = await gateFigures(
        query,
        final.map((s) => ({ id: String(s.row.id), assetKey: s.assetKey, caption: s.caption })),
        gateCfg,
      );
      const keptIds = new Set(kept.map((k) => k.id));
      final = final.filter((s) => keptIds.has(String(s.row.id)));
    } catch (err) {
      console.warn(`[RAG] figure gate failed (non-fatal): ${(err as Error).message?.slice(0, 100)}`);
    }
  }

  return final.slice(0, limit).map(({ row, assetKey }) => {
    const meta = row.metadata as
      | { documentTitle?: string; section?: string; page?: number; anchorChunkIndex?: number }
      | undefined;
    return {
      chunkId: row.id,
      documentId: row.document_id,
      fileId: row.file_id,
      content: row.content,
      chunkIndex: row.chunk_index,
      documentTitle: meta?.documentTitle ?? titleById.get(row.document_id),
      section: meta?.section,
      assetKey,
      page: meta?.page ?? null,
      chunkType: "figure",
      figureSelected: true,
      // Carried to the client so the answer can place this figure beside the
      // prose it belongs to, rather than guessing from its caption.
      anchorChunkIndex: meta?.anchorChunkIndex ?? null,
      vectorScore: 0,
      entityScore: 0,
      graphScore: 0,
      combinedScore: 0,
      rank: Number.MAX_SAFE_INTEGER,
      contextualPrefix: row.contextual_prefix ?? null,
      relatedEntities: [],
      isNeighbor: true,
    } as HybridSearchResult;
  });
}
