/**
 * rantai-kb 0.6.0 retrieval, mapped onto the in-process engine's shapes.
 *
 * The two v1 call sites (chat and Latihan) read retrieval through the hybrid
 * result type the old engine returns — `HybridRetrievalResult` from
 * lib/rag/retriever — because formatHybridContextForPrompt, groundingOf, the
 * ragSources mapping, selectedFigureNumbers and practice/passages.ts all
 * consume that shape. This module's whole job is to answer in it, so those
 * call sites work unchanged whichever engine ran.
 *
 * Field mapping notes (rantai-kb openapi 0.6.0: SearchResponseDto/ChunkDto/
 * SourceDto/RetrievalDto):
 *
 *  - vectorScore ← `retrieval.rerankScore` when the engine reranked, else
 *    `similarity` (see scaleOf: the embedder's similarity does not separate
 *    in-book from off-book questions). `scoreScale` tells the caller which
 *    threshold applies. `fusedScore` still fills `combinedScore` when present.
 *  - page: rantai-kb is 0-based ("0-based like every other `page` in the
 *    API"), and so is the old engine's (extractors/types.ts: "0-based page
 *    index"; the dashboard renders `page + 1` as "hal. N"). Both bases are
 *    the same, so pages pass through unchanged — the conversion is the
 *    identity. If rantai-kb ever changes base, this is the single place to
 *    fix.
 *  - chunkIndex/anchorChunkIndex are not exposed by the remote API; sources
 *    carry null and results carry a placeholder 0. Nothing on the routed call
 *    paths reads them (grounding, figure selection, passages, prompt
 *    formatting all use content/chunkType/assetKey/page/vectorScore).
 *  - figureSelected ← retrieval.arms contains "figure" (the direct figure
 *    arm), isNeighbor ← arms contains "neighbour": the remote equivalents of
 *    the local flags.
 *  - sources are marked kbOrigin: "remote" so the inline-figure loader knows
 *    to fetch bytes from rantai-kb's assets route instead of this app's S3.
 *    The marker is its own field — never overloading assetKey.
 */
import type { HybridRetrievalResult } from "@/lib/rag/retriever"
import type { HybridSearchResult, HybridSearchStats } from "@/lib/rag/hybrid-search"
import { pageFilterInForce } from "./page-filter"
import { remoteKbConfig } from "./routing"

export interface RemoteHybridOptions {
  /** rantai-kb knowledge base ids to search (from the route table only). */
  remoteKbIds: string[]
  maxChunks?: number
  /**
   * Narrow the search to one part of one rantai-kb document (the v1 API's
   * optional `chapter`, resolved by features/agent-api/chapter-scope.ts —
   * never taken from request input directly). rantai-kb 1.0.2 search
   * fields: `documentIds` (it only narrows the key's visible scope), plus
   * at most one of `section` (a `/structure` `sections[].id`) or
   * `pageRange` (inclusive, 0-based). Both of the latter require exactly
   * one document id; the server answers 400 otherwise.
   */
  scope?: RemoteSearchScope
}

export interface RemoteSearchScope {
  documentIds: [string]
  section?: string
  pageRange?: { start: number; end: number }
}

/**
 * `maxPerDocument` for every remote search, from KB_REMOTE_MAX_PER_DOCUMENT.
 * Unset, blank, non-integer or out of rantai-kb's accepted 1..50 ⇒ null and
 * the field is not sent (the server's own KB_MAX_PER_DOCUMENT default, off
 * unless configured there, applies — today's behaviour). A value above 50
 * is a 400 on the server, so it is dropped here rather than breaking every
 * search.
 */
export function remoteMaxPerDocument(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.KB_REMOTE_MAX_PER_DOCUMENT?.trim()
  if (!raw || !/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return n >= 1 && n <= 50 ? n : null
}

/**
 * The JSON body of one `/v1/search`. Exported for tests: the request
 * contract (which optional fields are sent, and when) lives here alone.
 *
 * The per-document cap is not sent on a single-document (chapter) search:
 * there every hit comes from that one document, so a cap of N would simply
 * cut the answer to N chunks.
 */
export function searchBody(
  query: string,
  options: RemoteHybridOptions,
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> {
  const body: Record<string, unknown> = { query, knowledgeBaseIds: options.remoteKbIds }
  if (options.maxChunks !== undefined) body.maxChunks = options.maxChunks
  const cap = remoteMaxPerDocument(env)
  if (cap !== null && !options.scope) body.maxPerDocument = cap
  if (options.scope) {
    body.documentIds = [...options.scope.documentIds]
    if (options.scope.section) body.section = options.scope.section
    else if (options.scope.pageRange) body.pageRange = { ...options.scope.pageRange }
  }
  return body
}

/** The remote answer in the old engine's shape, plus the fields only the
 *  remote engine can report. */
export interface RemoteHybridResult extends HybridRetrievalResult {
  sources: Array<HybridRetrievalResult["sources"][number] & { kbOrigin: "remote" }>
  /** Arms that failed on the remote engine, when any did. */
  degrades?: string[]
  /** Which scale `vectorScore` is on, so the caller picks the matching grounding threshold. */
  scoreScale: "rerank" | "similarity"
}

/** The fields of ChunkDto this mapping reads (rantai-kb 0.6.0). */
interface KbChunkDto {
  id: string
  content: string
  documentId: string
  documentTitle: string
  /** The app document id this rantai-kb document was ingested for. */
  externalRef?: string | null
  categories?: string[] | null
  section?: string | null
  page?: number | null
  chunkType?: string | null
  assetKey?: string | null
  contextualPrefix?: string | null
  similarity?: number | null
  retrieval?: { arms?: string[] | null; fusedScore?: number | null; rerankScore?: number | null } | null
}

/** The fields of SourceDto this mapping reads. */
interface KbSourceDto {
  documentId?: string | null
  documentTitle: string
  section?: string | null
  page?: number | null
  chunkType?: string | null
  assetKey?: string | null
}

/** The fields of SearchResponseDto this mapping reads. */
interface KbSearchResponseDto {
  context?: string | null
  chunks?: KbChunkDto[] | null
  sources?: KbSourceDto[] | null
  degrades?: string[] | null
  stats?: Partial<HybridSearchStats> | null
}

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v)

/**
 * The score grounding is judged on. 2026-11-19: `similarity` from this KB's embedder sits on a low,
 * overlapping scale (a correct rank-1 chunk at 0.20, an off-topic one at 0.34), so no threshold
 * separates in-book from off-book questions on it. The cross-encoder's `rerankScore` does (in-book
 * 0.89–0.998, off-book 0.00005–0.23 on the Kelas 7 benchmark). When the engine reranked any chunk the
 * whole response is judged on that scale, a chunk the reranker did not score counting as 0; with no
 * reranker at all it falls back to similarity and the route's similarity threshold.
 */
function scaleOf(response: KbSearchResponseDto): "rerank" | "similarity" {
  return (response.chunks ?? []).some((c) => finite(c.retrieval?.rerankScore)) ? "rerank" : "similarity"
}

function scoreOf(chunk: KbChunkDto, scale: "rerank" | "similarity"): number {
  if (scale === "rerank") {
    const rerank = chunk.retrieval?.rerankScore
    return finite(rerank) ? rerank : 0
  }
  return finite(chunk.similarity) ? chunk.similarity : 0
}

function toHybridResult(response: KbSearchResponseDto): RemoteHybridResult {
  const scale = scaleOf(response)
  const results: HybridSearchResult[] = (response.chunks ?? []).map((chunk, i) => {
    const arms = chunk.retrieval?.arms ?? []
    return {
      chunkId: chunk.id,
      documentId: chunk.documentId,
      content: chunk.content,
      // Not exposed by the remote API; see the module comment.
      chunkIndex: 0,
      documentTitle: chunk.documentTitle,
      section: chunk.section ?? undefined,
      category: chunk.categories?.[0],
      assetKey: chunk.assetKey ?? null,
      // Both engines are 0-based; passed through unchanged.
      page: chunk.page ?? null,
      chunkType: chunk.chunkType ?? null,
      anchorChunkIndex: null, // not exposed by the remote API
      figureSelected: arms.includes("figure"),
      vectorScore: scoreOf(chunk, scale),
      entityScore: 0,
      graphScore: 0,
      combinedScore: chunk.retrieval?.fusedScore ?? scoreOf(chunk, scale),
      rank: i + 1,
      contextualPrefix: chunk.contextualPrefix ?? null,
      externalRef: chunk.externalRef ?? null,
      relatedEntities: [],
      isNeighbor: arms.includes("neighbour"),
    }
  })

  const sources = (response.sources ?? []).map((s) => ({
    documentId: s.documentId ?? null,
    documentTitle: s.documentTitle,
    section: s.section ?? null,
    assetKey: s.assetKey ?? null,
    page: s.page ?? null,
    pages: s.page != null ? [s.page] : [],
    chunkType: s.chunkType ?? null,
    chunkIndex: null, // not exposed by the remote API
    anchorChunkIndex: null, // not exposed by the remote API
    kbOrigin: "remote" as const,
  }))

  const st = response.stats ?? {}
  const stats: HybridSearchStats = {
    totalTimeMs: st.totalTimeMs ?? 0,
    embeddingTimeMs: st.embeddingTimeMs ?? 0,
    vectorSearchTimeMs: st.vectorSearchTimeMs ?? 0,
    entitySearchTimeMs: st.entitySearchTimeMs ?? 0,
    graphSearchTimeMs: st.graphSearchTimeMs ?? 0,
    fusionTimeMs: st.fusionTimeMs ?? 0,
    vectorResults: st.vectorResults ?? 0,
    entityResults: st.entityResults ?? 0,
    graphResults: st.graphResults ?? 0,
    totalResults: st.totalResults ?? 0,
  }

  return {
    // The server assembles the context with the same [N] labels its sources
    // list is ordered by, so citations stay consistent by passing both
    // through untouched.
    context: response.context ?? "",
    sources,
    results,
    stats,
    scoreScale: scale,
    ...(response.degrades && response.degrades.length > 0 ? { degrades: response.degrades } : {}),
  }
}

/** Request helper in kb-client/index.ts's style: bearer key, hard timeout. */
async function remoteRequest<T>(
  path: string,
  init: RequestInit & { timeoutMs: number },
): Promise<T> {
  const cfg = remoteKbConfig()
  if (!cfg) throw new Error("KB remote routing is not configured (KB_REMOTE_URL / KB_REMOTE_API_KEY)")

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs)
  try {
    const headers = new Headers(init.headers)
    headers.set("authorization", `Bearer ${cfg.apiKey}`)
    if (init.body) headers.set("content-type", "application/json")

    const res = await fetch(`${cfg.baseUrl}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    })

    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(`KB remote ${res.status} on ${path}: ${text.slice(0, 300)}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Hybrid retrieval from rantai-kb, in the shape `smartHybridRetrieve`
 * returns. `hybrid` is not sent: rantai-kb's search is hybrid by
 * construction (its arms are dense/sparse/figure/…), so there is no flag to
 * raise.
 */
export async function remoteHybridRetrieve(
  query: string,
  options: RemoteHybridOptions,
): Promise<RemoteHybridResult> {
  const cfg = remoteKbConfig()
  if (!cfg) throw new Error("KB remote routing is not configured (KB_REMOTE_URL / KB_REMOTE_API_KEY)")

  const body = searchBody(query, options)

  const response = await remoteRequest<KbSearchResponseDto>("/v1/search", {
    method: "POST",
    body: JSON.stringify(body),
    timeoutMs: cfg.timeoutMs,
  })
  return toHybridResult(applyPageFilter(response ?? {}))
}

// ── multi-query: the original question plus its English translation ─────────
//
// For a KB whose books are English ("queryLanguage": "en" in the route
// table), one /v1/search per language, in parallel, merged into one answer.

/**
 * The dedupe key rantai-kb's own sources list uses, as far as the verified
 * 0.6.0 corpus shows: figures distinct by asset, text chunks collapsed by
 * title+section — the same semantics as the old engine's sourceDedupeKey
 * (retriever.ts). Replicated here rather than imported: lib/kb-client must
 * not reach into features or rag internals, and if the server's rule
 * changes, this is the one place to fix.
 */
function remoteSourceKey(c: { assetKey?: string | null; documentTitle?: string | null; section?: string | null }): string {
  const title = c.documentTitle || "Document"
  return c.assetKey ? `asset:${c.assetKey}` : `${title}-${c.section || ""}`
}

/**
 * Sources and context rebuilt from a chunk list, in list order, with the
 * server's own label format, so the [N] a chunk carries in the context is
 * exactly the position of its source card — the 1:1 mapping every consumer
 * of a hybrid result relies on (see the module comment in
 * features/agent-api/source-selection.ts). Used whenever this module changes
 * the server's chunk list: the multi-query merge and the page filter.
 */
function assembleFromChunks(chunks: KbChunkDto[]): { context: string; sources: KbSourceDto[] } {
  const sources: KbSourceDto[] = []
  const numberByKey = new Map<string, number>()
  for (const chunk of chunks) {
    const key = remoteSourceKey(chunk)
    if (!numberByKey.has(key)) {
      numberByKey.set(key, sources.length + 1)
      sources.push({
        documentId: chunk.documentId ?? null,
        documentTitle: chunk.documentTitle || "Document",
        section: chunk.section ?? null,
        page: chunk.page ?? null,
        chunkType: chunk.chunkType ?? null,
        assetKey: chunk.assetKey ?? null,
      })
    }
  }
  const context = chunks
    .map((chunk) => {
      const n = numberByKey.get(remoteSourceKey(chunk))
      const title = chunk.documentTitle || "Document"
      const label = `[${n}] ${title}${chunk.section ? ` — ${chunk.section}` : ""}`
      // The verified 0.6.0 format: label, blank line, content, entries
      // joined by the --- divider. The single-search path passes the
      // server's context through verbatim; this rebuild keeps the merged
      // answer byte-compatible in style with what the server would have
      // assembled for the same chunks.
      return `${label}\n\n${chunk.content}`
    })
    .join("\n\n---\n\n")
  return { context, sources }
}

/**
 * The response with front/back-matter chunks removed (page-filter.ts). An
 * untouched response is returned as is — the server's context passes
 * through verbatim whenever nothing was dropped or no filter is configured.
 */
function applyPageFilter(response: KbSearchResponseDto): KbSearchResponseDto {
  const filter = pageFilterInForce()
  if (filter.size === 0) return response
  const chunks = response.chunks ?? []
  const kept = chunks.filter((c) => !filter.excludes(c.externalRef, c.page))
  if (kept.length === chunks.length) return response
  console.log(`[kb-route] page-filter: dropped=${chunks.length - kept.length} kept=${kept.length}`)
  return { ...response, chunks: kept, ...assembleFromChunks(kept) }
}

/** The merged answer of two searches: the better score wins per chunk. */
function mergeSearchResponses(
  original: KbSearchResponseDto,
  english: KbSearchResponseDto,
  options: RemoteHybridOptions,
): KbSearchResponseDto {
  // Both searches ran on the same engine; if either reranked, the merged
  // list is judged on the reranker's scale (a chunk the reranker did not
  // see scores 0, exactly as a single response works).
  const scale: "rerank" | "similarity" =
    (original.chunks ?? []).some((c) => finite(c.retrieval?.rerankScore)) ||
    (english.chunks ?? []).some((c) => finite(c.retrieval?.rerankScore))
      ? "rerank"
      : "similarity"

  // Merge by chunk id, keeping the occurrence that scored higher — i.e. the
  // max rerankScore, with that occurrence's own similarity/arms/fusedScore
  // kept coherent around it. First insertion order breaks score ties.
  const byId = new Map<string, KbChunkDto>()
  for (const response of [original, english]) {
    for (const chunk of response.chunks ?? []) {
      if (!chunk?.id) continue
      const existing = byId.get(chunk.id)
      if (!existing || scoreOf(chunk, scale) > scoreOf(existing, scale)) byId.set(chunk.id, chunk)
    }
  }
  const chunks = [...byId.values()]
    .sort((a, b) => scoreOf(b, scale) - scoreOf(a, scale))
    .slice(0, options.maxChunks ?? Math.max((original.chunks ?? []).length, (english.chunks ?? []).length))

  // Sources and context are REBUILT from the merged chunks in merged order
  // (assembleFromChunks), so each chunk's [N] matches its source card.
  const { context, sources } = assembleFromChunks(chunks)

  // Stats: the two searches ran in parallel, so elapsed times are the max
  // and the result counts are the sum of what each search produced.
  const a = original.stats ?? {}
  const b = english.stats ?? {}
  const max = (x?: number | null, y?: number | null): number => Math.max(x ?? 0, y ?? 0)
  const sum = (x?: number | null, y?: number | null): number => (x ?? 0) + (y ?? 0)

  const degrades = [...new Set([...(original.degrades ?? []), ...(english.degrades ?? [])])]

  return {
    context,
    chunks,
    sources,
    ...(degrades.length > 0 ? { degrades } : {}),
    stats: {
      totalTimeMs: max(a.totalTimeMs, b.totalTimeMs),
      embeddingTimeMs: max(a.embeddingTimeMs, b.embeddingTimeMs),
      vectorSearchTimeMs: max(a.vectorSearchTimeMs, b.vectorSearchTimeMs),
      entitySearchTimeMs: max(a.entitySearchTimeMs, b.entitySearchTimeMs),
      graphSearchTimeMs: max(a.graphSearchTimeMs, b.graphSearchTimeMs),
      fusionTimeMs: max(a.fusionTimeMs, b.fusionTimeMs),
      vectorResults: sum(a.vectorResults, b.vectorResults),
      entityResults: sum(a.entityResults, b.entityResults),
      graphResults: sum(a.graphResults, b.graphResults),
      totalResults: sum(a.totalResults, b.totalResults),
    },
  }
}

/** The dual search's answer, plus whether both arms actually ran. */
export interface RemoteHybridMultiQueryResult extends RemoteHybridResult {
  /**
   * True when the translated query's search succeeded and the answer is the
   * MERGE of both. False when that arm failed on the way and the answer is
   * the original query's result alone — today's single-search behaviour.
   */
  bothSearched: boolean
}

/**
 * Two /v1/search calls in parallel — the original question and its English
 * translation (query-rewrite.ts's translateQueryToEnglish produced it) —
 * merged by chunk id with the max rerankScore kept, re-sorted and cut to
 * the requested count, in the same shape the single search returns.
 *
 * Failure policy: the ORIGINAL query's answer is the floor. If the
 * translated arm fails, the original result answers alone
 * (bothSearched: false); if the original arm fails, the remote path itself
 * failed and the error propagates — the caller falls back to the old
 * engine exactly as it does today.
 */
export async function remoteHybridRetrieveMultiQuery(
  query: string,
  translatedQuery: string,
  options: RemoteHybridOptions,
): Promise<RemoteHybridMultiQueryResult> {
  const cfg = remoteKbConfig()
  if (!cfg) throw new Error("KB remote routing is not configured (KB_REMOTE_URL / KB_REMOTE_API_KEY)")

  const body = (q: string): Record<string, unknown> => searchBody(q, options)

  const [original, english] = await Promise.allSettled([
    remoteRequest<KbSearchResponseDto>("/v1/search", {
      method: "POST",
      body: JSON.stringify(body(query)),
      timeoutMs: cfg.timeoutMs,
    }),
    remoteRequest<KbSearchResponseDto>("/v1/search", {
      method: "POST",
      body: JSON.stringify(body(translatedQuery)),
      timeoutMs: cfg.timeoutMs,
    }),
  ])

  if (original.status === "rejected") {
    throw original.reason instanceof Error ? original.reason : new Error(String(original.reason))
  }
  if (english.status === "rejected") {
    return { ...toHybridResult(applyPageFilter(original.value ?? {})), bothSearched: false }
  }
  return {
    ...toHybridResult(
      mergeSearchResponses(applyPageFilter(original.value ?? {}), applyPageFilter(english.value ?? {}), options),
    ),
    bothSearched: true,
  }
}

/**
 * One figure crop's bytes from rantai-kb: `GET /v1/documents/{id}/assets?
 * key=<assetKey>`. The server enforces that the key lives under the
 * document's own asset prefix; the caller still pre-checks the key belongs to
 * the document (see inline-figures.ts) so a tampered source is refused
 * without a round trip.
 */
export async function remoteAssetDownload(documentId: string, assetKey: string): Promise<Buffer> {
  const cfg = remoteKbConfig()
  if (!cfg) throw new Error("KB remote routing is not configured (KB_REMOTE_URL / KB_REMOTE_API_KEY)")

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs)
  try {
    const headers = new Headers()
    headers.set("authorization", `Bearer ${cfg.apiKey}`)

    const path = `/v1/documents/${encodeURIComponent(documentId)}/assets?key=${encodeURIComponent(assetKey)}`
    const res = await fetch(`${cfg.baseUrl}${path}`, { headers, signal: controller.signal })

    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(`KB remote ${res.status} on ${path}: ${text.slice(0, 200)}`)
    }
    return Buffer.from(await res.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}
