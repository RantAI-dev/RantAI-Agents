/**
 * One book page as a JPEG, rendered from the document's stored original PDF.
 *
 * rantai-kb keeps page images only for pages it rasterised (OCR / page arm);
 * a book ingested from its text layer answers `imageAssetKey: null` for every
 * page, so the page link of a routed source had nothing to show. The app still
 * holds every original PDF, so the page is rendered here instead: download the
 * PDF once to a local disk cache, render the one page with poppler's pdftoppm
 * (installed in the image for the document toolchain), cache the JPEG.
 *
 * A single page image is also what a student on a school network should get:
 * a 100 KB picture of the cited page, not a 40 MB textbook.
 *
 * Cache: AGENT_API_PAGE_CACHE_DIR (default <tmpdir>/elise-page-cache). At most
 * AGENT_API_PAGE_CACHE_PDFS originals (default 40) are kept; the oldest are
 * removed with their rendered pages.
 */
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

export interface PageRenderDeps {
  downloadFile: (key: string) => Promise<Buffer>
  /** Renders 0-based `page` of `pdfPath` to `outPrefix` + ".jpg". */
  renderPage?: (pdfPath: string, page: number, outPrefix: string) => Promise<void>
}

function cacheDir(env: NodeJS.ProcessEnv): string {
  return env.AGENT_API_PAGE_CACHE_DIR?.trim() || join(tmpdir(), "elise-page-cache")
}

function maxPdfs(env: NodeJS.ProcessEnv): number {
  const n = Number(env.AGENT_API_PAGE_CACHE_PDFS)
  return Number.isInteger(n) && n > 0 ? n : 40
}

async function pdftoppm(pdfPath: string, page: number, outPrefix: string): Promise<void> {
  const n = String(page + 1) // pdftoppm pages are 1-based; the app's are 0-based
  await run("pdftoppm", ["-f", n, "-l", n, "-r", "110", "-jpeg", "-jpegopt", "quality=80", "-singlefile", pdfPath, outPrefix], {
    timeout: 30_000,
  })
}

/** Drop the oldest cached originals (and their pages) beyond the limit. */
async function evict(dir: string, keep: number): Promise<void> {
  const entries = (await readdir(dir)).filter((f) => f.endsWith(".pdf"))
  if (entries.length <= keep) return
  const aged = await Promise.all(entries.map(async (f) => ({ f, t: (await stat(join(dir, f))).mtimeMs })))
  aged.sort((a, b) => a.t - b.t)
  for (const { f } of aged.slice(0, aged.length - keep)) {
    const id = f.slice(0, -4)
    for (const g of await readdir(dir)) if (g.startsWith(id) && !g.endsWith(".part")) await rm(join(dir, g), { force: true })
  }
}

/** The JPEG bytes of `page` (0-based) of the PDF stored at `s3Key`, or null if it has no such page. */
export async function renderPdfPage(
  s3Key: string,
  page: number,
  env: NodeJS.ProcessEnv,
  deps: PageRenderDeps,
): Promise<Buffer | null> {
  const dir = cacheDir(env)
  await mkdir(dir, { recursive: true })
  const id = createHash("sha256").update(s3Key).digest("hex").slice(0, 32)
  const pdfPath = join(dir, `${id}.pdf`)
  const outPrefix = join(dir, `${id}-p${page}`)
  const jpg = `${outPrefix}.jpg`

  try {
    return await readFile(jpg)
  } catch {
    // not rendered yet
  }
  try {
    await stat(pdfPath)
  } catch {
    const bytes = await deps.downloadFile(s3Key)
    // Write to a temp name first so a concurrent request never reads a half-written PDF.
    const tmp = `${pdfPath}.${process.pid}.${Date.now()}.part`
    await writeFile(tmp, bytes)
    await rename(tmp, pdfPath)
    await evict(dir, maxPdfs(env)).catch(() => {})
  }
  try {
    await (deps.renderPage ?? pdftoppm)(pdfPath, page, outPrefix)
    return await readFile(jpg)
  } catch {
    // Page beyond the end of the document, or a PDF poppler cannot read.
    return null
  }
}
