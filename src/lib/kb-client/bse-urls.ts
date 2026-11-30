/**
 * Official Kemendikdasmen BSE URLs for textbooks in the UGM corpus.
 *
 * Loaded from `KB_BSE_URLS_FILE`, or auto-discovered as `book-bse-urls.json`
 * next to `KB_CHAPTERS_FILE` so deployments that already mount `/app/kb-routes`
 * need no extra env var:
 *
 *   { "version": 1, "books": {
 *       "<docId>": {
 *         "bse_pdf_url": "https://static-sc.cloudapp.web.id/content/pdf/...pdf",
 *         "bse_catalog_url": "https://buku.kemendikdasmen.go.id/katalog/..."
 *       }
 *   } }
 *
 * Keys may be either the app document id (`externalRef`) or the remote
 * `rantai-kb` document id — indexing both lets chat sources (`source-links.ts`)
 * and chapter lists (`chapters.ts`) resolve in O(1) without extra DB lookups.
 */
import { readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

const STAT_INTERVAL_MS = 5_000

export interface BseBookUrls {
  bsePdfUrl?: string
  bseCatalogUrl?: string
}

export interface BseUrlTable {
  readonly size: number
  get(docId: string | null | undefined): BseBookUrls | null
}

const OFF: BseUrlTable = { size: 0, get: () => null }

const isHttpUrl = (v: unknown): v is string =>
  typeof v === "string" && (v.startsWith("https://") || v.startsWith("http://"))

function parse(raw: string): BseUrlTable | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null) return null
  const obj = parsed as Record<string, unknown>
  if (obj.version !== 1 || typeof obj.books !== "object" || obj.books === null || Array.isArray(obj.books)) {
    return null
  }

  const books = new Map<string, BseBookUrls>()
  for (const [docId, rawEntry] of Object.entries(obj.books as Record<string, unknown>)) {
    if (typeof rawEntry !== "object" || rawEntry === null || Array.isArray(rawEntry)) continue
    const e = rawEntry as Record<string, unknown>
    const bsePdfUrl = isHttpUrl(e.bse_pdf_url) ? e.bse_pdf_url : undefined
    const bseCatalogUrl = isHttpUrl(e.bse_catalog_url) ? e.bse_catalog_url : undefined
    if (bsePdfUrl || bseCatalogUrl) {
      books.set(docId, {
        ...(bsePdfUrl ? { bsePdfUrl } : {}),
        ...(bseCatalogUrl ? { bseCatalogUrl } : {}),
      })
    }
  }
  return {
    size: books.size,
    get(docId) {
      if (!docId) return null
      return books.get(docId) ?? null
    },
  }
}

function resolveFilePath(env: Record<string, string | undefined>): string | null {
  const explicit = env.KB_BSE_URLS_FILE?.trim()
  if (explicit) return explicit
  const chaptersFile = env.KB_CHAPTERS_FILE?.trim()
  if (chaptersFile) return join(dirname(chaptersFile), "book-bse-urls.json")
  return null
}

let cache: { path: string; statAt: number; mtimeMs: number | null; table: BseUrlTable } | null = null
let statIntervalMs = STAT_INTERVAL_MS

/** The BSE URL lookup table in force right now (OFF when unconfigured or absent). */
export function bseUrlsInForce(env: Record<string, string | undefined> = process.env): BseUrlTable {
  const path = resolveFilePath(env)
  if (!path) return OFF
  const now = Date.now()
  if (cache && cache.path === path && now - cache.statAt < statIntervalMs) return cache.table

  let mtimeMs: number | null = null
  try {
    mtimeMs = statSync(path).mtimeMs
  } catch {
    // absent: handled below
  }
  const previous = cache && cache.path === path ? cache : null
  if (previous && previous.mtimeMs === mtimeMs) {
    previous.statAt = now
    return previous.table
  }
  if (mtimeMs === null) {
    cache = { path, statAt: now, mtimeMs: null, table: OFF }
    return OFF
  }
  let table: BseUrlTable | null = null
  try {
    table = parse(readFileSync(path, "utf8"))
  } catch {
    table = null
  }
  if (!table) {
    console.warn(`[kb-route] invalid book-bse-urls file, keeping the previous one: ${path}`)
    cache = { path, statAt: now, mtimeMs, table: previous?.table ?? OFF }
    return cache.table
  }
  console.log(`[kb-route] book BSE URLs loaded: ${table.size} key(s) from ${path}`)
  cache = { path, statAt: now, mtimeMs, table }
  return table
}

/**
 * Build the wire BSE fields for one document + optional 0-based page.
 * Appends `#page=<page + 1>` to `bse_url` so PDF viewers jump directly
 * to the cited page.
 */
export function bseLinksForPage(
  docId: string | null | undefined,
  page: number | null | undefined,
  env: Record<string, string | undefined> = process.env,
): { bse_url?: string; bse_catalog_url?: string } {
  const entry = bseUrlsInForce(env).get(docId)
  if (!entry) return {}
  const out: { bse_url?: string; bse_catalog_url?: string } = {}
  if (entry.bsePdfUrl) {
    const fragment = typeof page === "number" && Number.isInteger(page) && page >= 0 ? `#page=${page + 1}` : ""
    out.bse_url = `${entry.bsePdfUrl}${fragment}`
  }
  if (entry.bseCatalogUrl) {
    out.bse_catalog_url = entry.bseCatalogUrl
  }
  return out
}

/** Test seam: reset cached file state. */
export function __resetBseUrlsCacheForTests(options: { statIntervalMs?: number } = {}): void {
  cache = null
  statIntervalMs = options.statIntervalMs ?? STAT_INTERVAL_MS
}
