/**
 * Front/back-matter page filter for rantai-kb results.
 *
 * A textbook's contents pages, index, glossary, bibliography and author
 * profiles are keyword soup: an index page lists every term in the book, so
 * it out-ranks the real page for in-book questions and, worse, gives an
 * off-book question ("integral parsial" against a Kelas 8 maths book) a
 * high-scoring hit that passes the grounding gate.
 *
 * Which pages those are is decided offline, once per book, and written to a
 * JSON file (KB_PAGE_FILTER_FILE) keyed by the app document id — the id
 * rantai-kb carries as `externalRef`, which survives a re-ingest of the same
 * book. The chunks themselves stay in the index, so the filter is reversible
 * without re-ingesting anything: remove the file and every page is served
 * again.
 *
 *   { "version": 1, "books": { "<docId>": { "pages": 212, "front": [3, 4], "backFrom": 196 } } }
 *
 * `front` lists single pages (0-based) and `backFrom` drops that page and
 * every page after it. Loading mirrors the route table (routing.ts): stat at
 * most every few seconds, re-read on a changed mtime, keep the last good
 * file when a new one is invalid, and switch off when the file is absent.
 */
import { readFileSync, statSync } from "node:fs"

const STAT_INTERVAL_MS = 5_000

interface BookPages {
  front: Set<number>
  backFrom: number | null
}

export interface PageFilter {
  /** Number of books the file covers; 0 means the filter is off. */
  readonly size: number
  /** True when this page of this book is front or back matter. */
  excludes(docId: string | null | undefined, page: number | null | undefined): boolean
}

const OFF: PageFilter = { size: 0, excludes: () => false }

function parse(raw: string): PageFilter | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null) return null
  const obj = parsed as Record<string, unknown>
  if (obj.version !== 1 || typeof obj.books !== "object" || obj.books === null || Array.isArray(obj.books)) return null

  const isPage = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0
  const books = new Map<string, BookPages>()
  for (const [docId, entry] of Object.entries(obj.books as Record<string, unknown>)) {
    if (typeof entry !== "object" || entry === null) return null
    const e = entry as Record<string, unknown>
    const front = Array.isArray(e.front) ? e.front.filter(isPage) : []
    const backFrom = isPage(e.backFrom) ? e.backFrom : null
    if (front.length === 0 && backFrom === null) continue
    books.set(docId, { front: new Set(front), backFrom })
  }
  return {
    size: books.size,
    excludes(docId, page) {
      if (!docId || page === null || page === undefined) return false
      const book = books.get(docId)
      if (!book) return false
      return book.front.has(page) || (book.backFrom !== null && page >= book.backFrom)
    },
  }
}

let cache: { path: string; statAt: number; mtimeMs: number | null; filter: PageFilter } | null = null

/** The filter in force for this process right now (OFF when unconfigured). */
export function pageFilterInForce(env: Record<string, string | undefined> = process.env): PageFilter {
  const path = env.KB_PAGE_FILTER_FILE?.trim()
  if (!path) return OFF
  const now = Date.now()
  if (cache && cache.path === path && now - cache.statAt < STAT_INTERVAL_MS) return cache.filter

  let mtimeMs: number | null = null
  try {
    mtimeMs = statSync(path).mtimeMs
  } catch {
    // absent: handled below
  }
  const previous = cache && cache.path === path ? cache : null
  if (previous && previous.mtimeMs === mtimeMs) {
    previous.statAt = now
    return previous.filter
  }
  if (mtimeMs === null) {
    // Removing the file is the rollback, so it must switch the filter off.
    cache = { path, statAt: now, mtimeMs: null, filter: OFF }
    return OFF
  }
  let filter: PageFilter | null = null
  try {
    filter = parse(readFileSync(path, "utf8"))
  } catch {
    filter = null
  }
  if (!filter) {
    console.warn(`[kb-route] invalid page-filter file, keeping the previous one: ${path}`)
    cache = { path, statAt: now, mtimeMs, filter: previous?.filter ?? OFF }
    return cache.filter
  }
  console.log(`[kb-route] page filter loaded: ${filter.size} book(s) from ${path}`)
  cache = { path, statAt: now, mtimeMs, filter }
  return filter
}

/** Test seam: forget the cached file state. */
export function __resetPageFilterCacheForTests(): void {
  cache = null
}
