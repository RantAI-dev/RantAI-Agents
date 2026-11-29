/**
 * rantai-kb's per-document structure, read for chapter-title extraction on
 * knowledge bases the route table has switched (GET /api/v1/mapel/chapters,
 * second-preference source).
 *
 * What 0.6.0 actually exposes for this (kb-api-0.6.0.md, verified live
 * 2026-11-19 on the UGM corpus):
 *
 *  - `GET /v1/documents?externalRef=<localId>` finds the KB copy of a local
 *    Document — the migration ingested every original with
 *    `externalRef = <local Document.id>`.
 *  - `GET /v1/documents/:id/structure` answers `pages` (`number`, 0-based,
 *    and `ocrText` — the page's stored text, recorded only for pages the
 *    ingest OCR'd) plus the chunk→page map. It carries NO outline and NO
 *    titles; a chunk's `section` exists only on `/v1/search` results, and
 *    for this corpus it is null (the books have text layers, so no page
 *    ever got `ocrText` either). So today this source yields nothing and
 *    the caller falls through to the chunk headings — but a scanned book,
 *    whose pages do carry `ocrText`, gets real titles from here.
 */
import { remoteKbConfig } from "./routing"

interface KbDocumentSummary {
  id: string
  knowledgeBaseIds?: string[] | null
}

interface KbStructureResponse {
  pages?: Array<{ number: number; ocrText?: string | null }> | null
  /** rantai-kb 1.0 outline v2 (additive; absent on older servers). */
  sections?: KbSectionDto[] | null
}

/** The fields of one outline-v2 section this client reads (rantai-kb 1.0.2
 *  `SectionDto`: id, title, level, path, pageStart, pageEnd, chunkStart,
 *  chunkEnd, estimatedChars, marker). Page bounds are inclusive and 0-based,
 *  null when the section's chunks carry no page. */
export interface KbSectionDto {
  id: string
  title: string
  level?: number | null
  pageStart?: number | null
  pageEnd?: number | null
  marker?: string | null
}

/** What a chapter-scoped search needs from the KB copy of a book. */
export interface RemoteDocumentOutline {
  /** The rantai-kb document id (the `documentIds` entry for /v1/search). */
  kbDocumentId: string
  sections: KbSectionDto[]
  /** Highest 0-based page the KB copy has, null when it reports no pages. */
  lastPage: number | null
}

/** One page's stored text, in page order — the units a heading scan reads. */
export interface RemoteTextUnit {
  text: string
  /** 0-based, rantai-kb pages are 0-based like every page in this API. */
  page: number
}

async function kbGet<T>(path: string, apiKey: string, baseUrl: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers = new Headers()
    headers.set("authorization", `Bearer ${apiKey}`)
    const res = await fetch(`${baseUrl}${path}`, { headers, signal: controller.signal })
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(`KB remote ${res.status} on ${path}: ${text.slice(0, 200)}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The OCR'd page texts of the KB copy of `localDocumentId`, or null when
 * the document has no KB copy in `remoteKbIds`, or no page text exists.
 * Throws on transport errors — the caller falls through to the next
 * chapter-title source, never fails the request.
 */
/**
 * The KB copy of `localDocumentId` that lives in one of `remoteKbIds`, or
 * null. The KB is tenant-scoped by its key; a copy outside the routed
 * knowledge bases is never returned.
 */
async function findRemoteDocument(
  localDocumentId: string,
  remoteKbIds: string[],
  cfg: NonNullable<ReturnType<typeof remoteKbConfig>>,
): Promise<KbDocumentSummary | null> {
  const listPath =
    `/v1/documents?limit=5&externalRef=${encodeURIComponent(localDocumentId)}` +
    remoteKbIds.map((id) => `&knowledgeBaseIds=${encodeURIComponent(id)}`).join("")
  const list = await kbGet<{ documents?: KbDocumentSummary[] | null }>(listPath, cfg.apiKey, cfg.baseUrl, cfg.timeoutMs)
  return (
    (list.documents ?? []).find((d) => (d.knowledgeBaseIds ?? []).some((kbId) => remoteKbIds.includes(kbId))) ?? null
  )
}

/**
 * The rantai-kb id and outline-v2 sections of the KB copy of
 * `localDocumentId`, or null when no copy exists in `remoteKbIds` (or the
 * remote is unconfigured). Throws on transport errors.
 */
export async function remoteDocumentOutline(
  localDocumentId: string,
  remoteKbIds: string[],
): Promise<RemoteDocumentOutline | null> {
  const cfg = remoteKbConfig()
  if (!cfg) return null
  const doc = await findRemoteDocument(localDocumentId, remoteKbIds, cfg)
  if (!doc) return null
  const structure = await kbGet<KbStructureResponse>(
    `/v1/documents/${encodeURIComponent(doc.id)}/structure`,
    cfg.apiKey,
    cfg.baseUrl,
    cfg.timeoutMs,
  )
  const pageNumbers = (structure.pages ?? []).map((p) => p.number).filter((n) => Number.isInteger(n) && n >= 0)
  const sections = (structure.sections ?? []).filter(
    (s): s is KbSectionDto => !!s && typeof s.id === "string" && s.id.length > 0 && typeof s.title === "string",
  )
  return {
    kbDocumentId: doc.id,
    sections,
    lastPage: pageNumbers.length > 0 ? Math.max(...pageNumbers) : null,
  }
}

export async function remoteDocumentTexts(
  localDocumentId: string,
  remoteKbIds: string[],
): Promise<RemoteTextUnit[] | null> {
  const cfg = remoteKbConfig()
  if (!cfg) return null

  // The KB is tenant-scoped by its key; keep only the copy that lives in the
  // knowledge bases this group was routed to.
  const doc = await findRemoteDocument(localDocumentId, remoteKbIds, cfg)
  if (!doc) return null

  const structure = await kbGet<KbStructureResponse>(
    `/v1/documents/${encodeURIComponent(doc.id)}/structure`,
    cfg.apiKey,
    cfg.baseUrl,
    cfg.timeoutMs,
  )
  const units = (structure.pages ?? [])
    .filter((p) => typeof p.ocrText === "string" && p.ocrText!.length > 0)
    .map((p) => ({ text: p.ocrText as string, page: p.number }))
  return units.length > 0 ? units : null
}
