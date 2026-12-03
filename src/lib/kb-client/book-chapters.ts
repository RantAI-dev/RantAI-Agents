/**
 * Precomputed chapter lists for rantai-kb books.
 *
 * Building a subject's chapter picker on the first request used to read each
 * book's PDF outline, its KB page texts and its chunks, then cache the result
 * in an S3 sidecar. On the UGM corpus that costs minutes for the first call,
 * and most books still end up with no chapters at all.
 *
 * An offline scanner now decides the chapters once and writes them to a JSON
 * file (KB_CHAPTERS_FILE) keyed by the app document id — the id the API
 * already sees, which survives a re-ingest of the same book:
 *
 *   { "version": 1, "generated": "...", "books": {
 *       "<docId>": { "source": "outline", "pages": 212, "chapters": [
 *         { "number": 1, "title": "Di Mana Indonesia Berada", "page": 12,
 *           "printedPage": 1,
 *           "topics": [{ "title": "Letak Geografis Indonesia", "page": 14 }] }
 *       ] } } }
 *
 * `page` is 0-based, the same base as every `page` in the API. Only books the
 * scanner validated are in the file; one malformed book entry is dropped
 * without discarding the other books. Loading mirrors the route table
 * (routing.ts) and the page filter (page-filter.ts): stat at most every few
 * seconds, re-read on a changed mtime, keep the last good file when a new one
 * is invalid, and switch off when the file is absent.
 */
import { readFileSync, statSync } from "node:fs"

const STAT_INTERVAL_MS = 5_000

const SOURCES = new Set(["outline", "toc", "header", "font"])

/** One topic as the API serves it; present only for precomputed chapters. */
export interface BookTopic {
  title: string
  /** 0-based page, or null when the scanner could not place the topic. */
  page: number | null
}

/** One chapter from the precomputed file. */
export interface BookChapter {
  title: string
  number: number | null
  page: number | null
  /** Short 1-sentence summary of the chapter's concrete curriculum concepts. */
  description?: string
  /** Omitted when the scanner found no topics — the wire shape is optional. */
  topics?: BookTopic[]
}

export interface BookChapters {
  /** Number of usable books the file covers; 0 means the source is off. */
  readonly size: number
  /** This book's chapters, or null when the file does not cover it. */
  get(docId: string | null | undefined): BookChapter[] | null
}

const OFF: BookChapters = { size: 0, get: () => null }

/** A 0-based page number, or null (the API's placeholder for an unknown page). */
const isNullablePage = (v: unknown): v is number | null =>
  v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0)

const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v)

/**
 * One book entry, or null when it is malformed. The API only reads chapters
 * and topics, so those are validated strictly; the scanner's metadata is
 * checked when present but its absence does not discard usable chapters.
 */
function parseBook(entry: unknown): BookChapter[] | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null
  const e = entry as Record<string, unknown>
  if (e.source !== undefined && (typeof e.source !== "string" || !SOURCES.has(e.source))) return null
  if (e.pages !== undefined && (!isNumber(e.pages) || !Number.isInteger(e.pages) || e.pages < 0)) return null
  if (!Array.isArray(e.chapters)) return null

  const chapters: BookChapter[] = []
  for (const raw of e.chapters) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null
    const c = raw as Record<string, unknown>
    if (typeof c.title !== "string" || c.title.trim().length === 0) return null
    if (c.number !== null && (!isNumber(c.number) || !Number.isInteger(c.number) || c.number <= 0)) return null
    if (!isNullablePage(c.page)) return null
    if (c.printedPage !== undefined && c.printedPage !== null && (!isNumber(c.printedPage) || !Number.isInteger(c.printedPage))) return null

    let topics: BookTopic[] | undefined
    if (c.topics !== undefined) {
      if (!Array.isArray(c.topics)) return null
      topics = []
      for (const rawTopic of c.topics) {
        if (typeof rawTopic !== "object" || rawTopic === null || Array.isArray(rawTopic)) return null
        const t = rawTopic as Record<string, unknown>
        if (typeof t.title !== "string" || t.title.trim().length === 0) return null
        if (!isNullablePage(t.page)) return null
        topics.push({ title: t.title, page: t.page })
      }
    }
    const description =
      typeof c.description === "string" && c.description.trim().length > 0 ? c.description.trim() : undefined
    chapters.push({
      title: c.title,
      number: c.number as number | null,
      page: c.page,
      ...(description ? { description } : {}),
      ...(topics ? { topics } : {}),
    })
  }
  return chapters
}

function parse(raw: string): BookChapters | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null) return null
  const obj = parsed as Record<string, unknown>
  if (obj.version !== 1 || typeof obj.books !== "object" || obj.books === null || Array.isArray(obj.books)) return null

  const books = new Map<string, BookChapter[]>()
  for (const [docId, entry] of Object.entries(obj.books as Record<string, unknown>)) {
    const chapters = parseBook(entry)
    if (chapters !== null) books.set(docId, chapters)
  }
  return {
    size: books.size,
    get(docId) {
      if (!docId) return null
      return books.get(docId) ?? null
    },
  }
}

let cache: { path: string; statAt: number; mtimeMs: number | null; chapters: BookChapters } | null = null
let statIntervalMs = STAT_INTERVAL_MS

/** The precomputed chapters in force for this process right now (OFF when unconfigured). */
export function bookChaptersInForce(env: Record<string, string | undefined> = process.env): BookChapters {
  const path = env.KB_CHAPTERS_FILE?.trim()
  if (!path) return OFF
  const now = Date.now()
  if (cache && cache.path === path && now - cache.statAt < statIntervalMs) return cache.chapters

  let mtimeMs: number | null = null
  try {
    mtimeMs = statSync(path).mtimeMs
  } catch {
    // absent: handled below
  }
  const previous = cache && cache.path === path ? cache : null
  if (previous && previous.mtimeMs === mtimeMs) {
    previous.statAt = now
    return previous.chapters
  }
  if (mtimeMs === null) {
    // Removing the file is the rollback, so it must switch the source off.
    cache = { path, statAt: now, mtimeMs: null, chapters: OFF }
    return OFF
  }
  let chapters: BookChapters | null = null
  try {
    chapters = parse(readFileSync(path, "utf8"))
  } catch {
    chapters = null
  }
  if (!chapters) {
    console.warn(`[kb-route] invalid book-chapters file, keeping the previous one: ${path}`)
    cache = { path, statAt: now, mtimeMs, chapters: previous?.chapters ?? OFF }
    return cache.chapters
  }
  console.log(`[kb-route] book chapters loaded: ${chapters.size} book(s) from ${path}`)
  cache = { path, statAt: now, mtimeMs, chapters }
  return chapters
}

/** Test seam: forget the cached file state (and optionally stat on every call). */
export function __resetBookChaptersCacheForTests(options: { statIntervalMs?: number } = {}): void {
  cache = null
  statIntervalMs = options.statIntervalMs ?? STAT_INTERVAL_MS
}
