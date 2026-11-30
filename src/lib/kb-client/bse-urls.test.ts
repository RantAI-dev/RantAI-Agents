import { afterEach, describe, expect, it } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { __resetBseUrlsCacheForTests, bseLinksForPage, bseUrlsInForce } from "./bse-urls"

const dirs: string[] = []
function makeTempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "bse-urls-test-"))
  dirs.push(d)
  return d
}

afterEach(() => {
  __resetBseUrlsCacheForTests()
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe("bseUrlsInForce & bseLinksForPage", () => {
  it("returns OFF when unconfigured or file is absent", () => {
    expect(bseUrlsInForce({}).size).toBe(0)
    expect(bseLinksForPage("doc-1", 5, {})).toEqual({})
    expect(bseUrlsInForce({ KB_BSE_URLS_FILE: "/nonexistent/book-bse-urls.json" }).size).toBe(0)
  })

  it("loads valid entries, appends 1-based #page fragment, and handles catalog-only entries", () => {
    const dir = makeTempDir()
    const file = join(dir, "book-bse-urls.json")
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        books: {
          "doc-pdf": {
            bse_pdf_url: "https://static-sc.cloudapp.web.id/content/pdf/bukuteks/kurikulum21/IPA_BS_KLS_VII.pdf",
            bse_catalog_url: "https://buku.kemendikdasmen.go.id/katalog/ipa-kelas-vii",
          },
          "doc-cat-only": {
            bse_catalog_url: "https://buku.kemendikdasmen.go.id/katalog/sejarah-xi",
          },
          "doc-bad": {
            bse_pdf_url: "javascript:alert(1)",
          },
        },
      }),
    )

    const env = { KB_BSE_URLS_FILE: file }
    expect(bseUrlsInForce(env).size).toBe(2)

    expect(bseLinksForPage("doc-pdf", 31, env)).toEqual({
      bse_url: "https://static-sc.cloudapp.web.id/content/pdf/bukuteks/kurikulum21/IPA_BS_KLS_VII.pdf#page=32",
      bse_catalog_url: "https://buku.kemendikdasmen.go.id/katalog/ipa-kelas-vii",
    })
    expect(bseLinksForPage("doc-pdf", null, env)).toEqual({
      bse_url: "https://static-sc.cloudapp.web.id/content/pdf/bukuteks/kurikulum21/IPA_BS_KLS_VII.pdf",
      bse_catalog_url: "https://buku.kemendikdasmen.go.id/katalog/ipa-kelas-vii",
    })
    expect(bseLinksForPage("doc-cat-only", 10, env)).toEqual({
      bse_catalog_url: "https://buku.kemendikdasmen.go.id/katalog/sejarah-xi",
    })
    expect(bseLinksForPage("doc-bad", 0, env)).toEqual({})
  })

  it("auto-discovers book-bse-urls.json beside KB_CHAPTERS_FILE", () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, "book-bse-urls.json"),
      JSON.stringify({
        version: 1,
        books: {
          "doc-a": {
            bse_pdf_url: "https://static-sc.cloudapp.web.id/a.pdf",
          },
        },
      }),
    )
    const env = { KB_CHAPTERS_FILE: join(dir, "book-chapters.json") }
    expect(bseLinksForPage("doc-a", 0, env)).toEqual({
      bse_url: "https://static-sc.cloudapp.web.id/a.pdf#page=1",
    })
  })
})
