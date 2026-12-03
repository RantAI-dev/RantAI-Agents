/**
 * The optional `chapter` field of a v1 chat or `practice/generate` request:
 * search only inside one chapter of one book.
 *
 * ── The id ──────────────────────────────────────────────────────────────
 *
 * A chapter is named exactly as GET /api/v1/mapel/chapters lists it, in its
 * `id` field: `<documentId>:bab-<number>`, or `<documentId>:p<page>` for a
 * chapter whose source names no number (chapters.ts, chapterIdOf /
 * withChapterIds). `documentId` is the app document id the chapters list
 * already returns, so a client holding a list entry can also build the id
 * itself from `documentId` + `number`.
 *
 * ── Resolution ──────────────────────────────────────────────────────────
 *
 *  1. TENANCY. The document must sit in the knowledge-base groups the
 *     request already resolved to (`mapel` / `knowledge_base_ids` / the
 *     assistant's configured set — every one of them confined to the
 *     authenticated assistant's scope by resolveRequestedGroupIds), subtree
 *     included. Anything else — another grade's book, another tenant's, an
 *     id that never existed — is the SAME 400, so the field cannot be used
 *     to probe which documents exist elsewhere. Nothing is searched.
 *  2. The chapter must be one of that document's chapters, by exact id
 *     (the same list the chapters route serves, same cache).
 *  3. The document's group must be routed to rantai-kb: only the remote
 *     engine can narrow a search to part of a document. An unrouted subject
 *     is a 400, never an unscoped search.
 *  4. Pages: the chapter's page to the page before the next chapter of the
 *     same book (or the KB copy's last page for the last chapter), 0-based
 *     inclusive — rantai-kb's `pageRange` base.
 *  5. Section: when the KB copy's outline v2 has a section whose title is
 *     the chapter's and whose page span matches the chapter's (±1 page at
 *     each end), its id is used instead (chunk-precise boundaries). A
 *     section that is only part of the chapter, or spans more, is not used —
 *     the page range is.
 *
 * Transport failures talking to rantai-kb are a 503: the chapter is valid,
 * the scope just cannot be built right now.
 */
import { prisma } from "@/lib/prisma"
import { aliveDocumentWhere } from "@/features/knowledge/documents/where-alive"
import { expandGroupIds } from "@/features/knowledge/groups/tree"
import { remoteKbConfig, resolveRemoteRoute, type RemoteRoute } from "@/lib/kb-client/routing"
import { remoteDocumentOutline, type KbSectionDto, type RemoteDocumentOutline } from "@/lib/kb-client/remote-structure"
import type { RemoteSearchScope } from "@/lib/kb-client/remote-hybrid"
import { LruCache } from "@/lib/rag/lru-cache"
import { chaptersForDocument, withChapterIds, type Chapter } from "./chapters"

/** `<documentId>:bab-<n>` or `<documentId>:p<page>`. Document ids are cuids. */
const CHAPTER_ID = /^([A-Za-z0-9_-]{1,64}):(?:bab-([1-9]\d{0,2})|p(\d{1,5}))$/

export interface ParsedChapterId {
  documentId: string
  number: number | null
  page: number | null
}

export function parseChapterId(raw: string): ParsedChapterId | null {
  const m = CHAPTER_ID.exec(raw.trim())
  if (!m) return null
  return {
    documentId: m[1],
    number: m[2] !== undefined ? Number(m[2]) : null,
    page: m[3] !== undefined ? Number(m[3]) : null,
  }
}

/** A resolved chapter: what retrieval needs, plus what the response echoes. */
export interface ChapterScope {
  /** The id as the caller sent it (trimmed). */
  chapterId: string
  /** The routed group the book lives in — retrieval runs against it alone. */
  groupIds: string[]
  /** The `/v1/search` narrowing: one rantai-kb document + section or pages. */
  remote: RemoteSearchScope
  /** The chapter's title as the chapters list shows it. */
  title: string
  /** Optional 1-sentence summary of what the chapter teaches. */
  description?: string
}

/**
 * "Jelaskan bab ini", "rangkum materi ini", "ajari aku": a request about the
 * chapter as a whole names nothing the reranker can match, so the chapter
 * search scores it as ungrounded (0.01-0.07 against a 0.7 gate). Such a
 * request is searched with the chapter's title (and description, when
 * available) in front. A question about a particular thing ("apa itu tuas?",
 * or an off-topic one) is searched as sent, so the grounding gate still
 * refuses what the chapter does not cover.
 */
const CHAPTER_OVERVIEW =
  /\b(?:(?:bab|materi|topik|pelajaran|subbab|unit|chapter)\s+ini|this\s+(?:chapter|unit|lesson)|rangkum\w*|ringkas\w*|ikhtisar|ajari(?:n)?\s+(?:aku|saya)|mulai\s+(?:belajar|dari\s+awal)|summari[sz]e)\b/i

export function isChapterOverviewRequest(text: string): boolean {
  return CHAPTER_OVERVIEW.test(text)
}

/** The retrieval query for a chapter-scoped request (see CHAPTER_OVERVIEW). */
export function chapterRetrievalQuery(scope: ChapterScope | undefined, rawUserQuery: string, query: string): string {
  if (!scope || !scope.title.trim() || !isChapterOverviewRequest(rawUserQuery)) return query
  const desc = scope.description?.trim()
  return desc ? `${scope.title.trim()}. ${desc} ${query}` : `${scope.title.trim()}. ${query}`
}

/** One-line prompt context telling Tanya/Belajar tutors which chapter is active. */
export function chapterPromptNote(scope: ChapterScope | undefined): string {
  if (!scope || !scope.title.trim()) return ""
  const desc = scope.description?.trim()
  return desc
    ? `\n\nFokus bab aktif siswa: "${scope.title.trim()}" — ${desc}`
    : `\n\nFokus bab aktif siswa: "${scope.title.trim()}".`
}

export type ChapterScopeResult =
  | { ok: true; scope: ChapterScope }
  | { ok: false; status: number; message: string; type: string; code: string }

const bad = (message: string, code: string): ChapterScopeResult => ({
  ok: false,
  status: 400,
  message,
  type: "invalid_request_error",
  code,
})

/** KB copy lookups are two GETs (the documents list + /structure); cache the
 *  outline per book and routed KB set. Held on globalThis like chapters.ts's
 *  cache: Next.js can instantiate this module more than once per process. */
const OUTLINE_TTL_MS = 10 * 60_000
const globalForScope = globalThis as unknown as { __v1ChapterOutlineCache?: LruCache<string, RemoteDocumentOutline> }
globalForScope.__v1ChapterOutlineCache ??= new LruCache<string, RemoteDocumentOutline>({ maxSize: 256, ttlMs: OUTLINE_TTL_MS })

/** Test seam. */
export function __resetChapterScopeCacheForTests(): void {
  globalForScope.__v1ChapterOutlineCache?.clear()
}

async function outlineOf(documentId: string, route: RemoteRoute): Promise<RemoteDocumentOutline | null> {
  const cache = globalForScope.__v1ChapterOutlineCache!
  const key = `${documentId}|${[...route.remoteKbIds].sort().join(",")}`
  const hit = cache.get(key)
  if (hit) return hit
  const outline = await remoteDocumentOutline(documentId, route.remoteKbIds)
  if (outline) cache.set(key, outline)
  return outline
}

/** Lowercase words only, with any `Bab N` / `Chapter N` prefix removed. */
function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/^\s*(?:bab|chapter)\s+(?:[0-9]+|[ivxlcdm]+)\b[\s.:—–-]*/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

/**
 * The outline-v2 section that IS this chapter, or null. Exported for tests.
 * Title must match (one contains the other, at least 4 characters) and the
 * page span must match within one page at each end.
 */
export function matchingSection(
  sections: KbSectionDto[],
  chapter: { title: string; start: number; end: number },
): KbSectionDto | null {
  const want = titleKey(chapter.title)
  if (want.length < 4) return null
  const candidates = sections.filter((s) => {
    if (typeof s.pageStart !== "number" || typeof s.pageEnd !== "number") return false
    if (Math.abs(s.pageStart - chapter.start) > 1 || Math.abs(s.pageEnd - chapter.end) > 1) return false
    const got = titleKey(s.title)
    return got.length >= 4 && (got.includes(want) || want.includes(got))
  })
  if (candidates.length === 0) return null
  // The outermost matching heading (smallest level) is the chapter itself.
  return candidates.sort((a, b) => (a.level ?? 99) - (b.level ?? 99))[0]
}

/** The last page of `chapter`: the page before the book's next chapter. */
function chapterEnd(chapters: Chapter[], start: number, lastPage: number | null): number | null {
  const next = chapters
    .map((c) => c.page)
    .filter((p): p is number => typeof p === "number" && p > start)
    .sort((a, b) => a - b)[0]
  if (next !== undefined) return next - 1
  return lastPage !== null && lastPage >= start ? lastPage : null
}

/**
 * Resolve a request's `chapter` within the knowledge-base groups the request
 * already resolved to. `groupIds` MUST be the output of
 * resolveRequestedGroupIds (assistant-scoped), never request input.
 */
export async function resolveChapterScope(
  rawChapter: string,
  groupIds: string[] | undefined,
  mapelHint?: string,
): Promise<ChapterScopeResult> {
  const chapterId = rawChapter.trim()
  const listHint = mapelHint
    ? `Call GET /api/v1/mapel/chapters?mapel=${encodeURIComponent(mapelHint)} for the list.`
    : "Call GET /api/v1/mapel/chapters?mapel=<mapel> for the list."
  const parsed = parseChapterId(chapterId)
  if (!parsed) {
    return bad(
      `Invalid chapter "${chapterId.slice(0, 100)}": expected the \`id\` of a GET /api/v1/mapel/chapters entry ("<documentId>:bab-<number>" or "<documentId>:p<page>").`,
      "invalid_chapter",
    )
  }
  const unknown = bad(`Unknown chapter "${chapterId}" for this assistant. ${listHint}`, "unknown_chapter")
  if (!groupIds || groupIds.length === 0) return unknown

  // 1. Tenancy: the book must be linked to a group inside the request's
  //    resolved scope. Same query shape as chapters.ts documentsInGroups.
  const scope = await expandGroupIds(groupIds)
  if (scope.length === 0) return unknown
  const doc = await prisma.document.findFirst({
    where: {
      id: parsed.documentId,
      ...aliveDocumentWhere,
      groups: { some: { groupId: { in: scope } } },
    },
    select: {
      id: true,
      title: true,
      s3Key: true,
      fileType: true,
      updatedAt: true,
      groups: { where: { groupId: { in: scope } }, select: { groupId: true } },
    },
  })
  if (!doc) return unknown

  // 3 (before 2, which may read the KB). Only a routed group can be scoped.
  const docGroups = [...new Set(doc.groups.map((g) => g.groupId))]
  const routedGroup = remoteKbConfig() ? docGroups.find((g) => resolveRemoteRoute([g]) !== null) : undefined
  const route = routedGroup ? resolveRemoteRoute([routedGroup]) : null
  if (!routedGroup || !route) {
    return bad(
      `Chapter "${chapterId}" cannot be searched on its own: this subject's books are not served by the chapter-aware knowledge base yet. Send the request without \`chapter\`.`,
      "chapter_not_supported",
    )
  }

  // 2. The chapter, by exact id, from the same list the chapters route serves.
  const chapters = withChapterIds(await chaptersForDocument(doc, route))
  const chapter = chapters.find((c) => c.id === chapterId)
  if (!chapter) return unknown
  if (chapter.page === null) {
    return bad(`Chapter "${chapterId}" has no known page, so it cannot be searched on its own.`, "chapter_not_searchable")
  }

  // 4 + 5. The KB copy: its id, last page and outline.
  let outline: RemoteDocumentOutline | null
  try {
    outline = await outlineOf(doc.id, route)
  } catch (err) {
    console.warn(`[V1 API] chapter scope: KB outline failed for ${doc.id}: ${(err as Error).message?.slice(0, 160)}`)
    return {
      ok: false,
      status: 503,
      message: "The knowledge base is temporarily unavailable for chapter-scoped requests. Retry, or send the request without `chapter`.",
      type: "server_error",
      code: "chapter_unavailable",
    }
  }
  if (!outline) {
    return bad(`Chapter "${chapterId}" is not searchable: its book is not in the knowledge base yet.`, "chapter_not_searchable")
  }

  const start = chapter.page
  const end = chapterEnd(chapters, start, outline.lastPage)
  if (end === null) {
    return bad(`Chapter "${chapterId}" has no known page range, so it cannot be searched on its own.`, "chapter_not_searchable")
  }
  const section = matchingSection(outline.sections, { title: chapter.title, start, end })

  console.log(
    `[V1 API] chapter scope: chapter=${chapterId} kbDoc=${outline.kbDocumentId} ` +
      (section ? `section=${section.id}` : `pages=${start}-${end}`),
  )
  return {
    ok: true,
    scope: {
      chapterId,
      title: chapter.title,
      ...(chapter.description ? { description: chapter.description } : {}),
      groupIds: [routedGroup],
      remote: section
        ? { documentIds: [outline.kbDocumentId], section: section.id }
        : { documentIds: [outline.kbDocumentId], pageRange: { start, end } },
    },
  }
}
