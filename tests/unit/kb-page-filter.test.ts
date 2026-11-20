import { afterEach, beforeEach, describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { __resetRemoteRouteCacheForTests } from "@/lib/kb-client/routing"
import { __resetPageFilterCacheForTests } from "@/lib/kb-client/page-filter"
import { retrieveForGroups } from "@/features/agent-api/kb-retrieval"
import { groundingOf } from "@/features/agent-api/grounding"

// Book "app-doc-1" (rantai-kb externalRef) has 200 pages: 4 is its contents page and 190 onward
// is glossary/index. An off-book question ("integral parsial") hits the index page hardest.
const chunk = (id: string, page: number, rerankScore: number, externalRef = "app-doc-1") => ({
  id, content: `isi halaman ${page}`, documentId: "kb-doc-1", documentTitle: "Matematika VIII", externalRef, page,
  similarity: 0.3, retrieval: { arms: ["dense"], rerankScore },
})

let dir = ""
const realFetch = globalThis.fetch
function serve(chunks: unknown[]) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ context: "SERVER-CONTEXT", chunks, sources: [{ documentTitle: "server" }] }), {
      status: 200, headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch
}
const writeFilter = (books: unknown) => {
  fs.writeFileSync(path.join(dir, "pages.json"), JSON.stringify({ version: 1, books }))
  process.env.KB_PAGE_FILTER_FILE = path.join(dir, "pages.json")
  __resetPageFilterCacheForTests()
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kbpages-"))
  fs.writeFileSync(path.join(dir, "routes.json"), JSON.stringify({ version: 1, groundedMinRerank: 0.7, routes: { g1: { remoteKbId: "kb1", enabled: true } } }))
  process.env.KB_REMOTE_ROUTES_FILE = path.join(dir, "routes.json")
  process.env.KB_REMOTE_URL = "http://kb.test"
  process.env.KB_REMOTE_API_KEY = "k"
  __resetRemoteRouteCacheForTests({ statIntervalMs: 0 })
  __resetPageFilterCacheForTests()
})
afterEach(() => {
  globalThis.fetch = realFetch
  fs.rmSync(dir, { recursive: true, force: true })
  for (const k of ["KB_REMOTE_ROUTES_FILE", "KB_REMOTE_URL", "KB_REMOTE_API_KEY", "KB_PAGE_FILTER_FILE"]) delete process.env[k]
})

const run = async () => {
  const { result, groundedMinScore } = await retrieveForGroups("integral parsial", { groupIds: ["g1"] })
  return { result, grounded: groundingOf(result.results.map((r) => r.vectorScore), groundedMinScore).grounded }
}

describe("front/back-matter page filter", () => {
  it("drops index and contents pages, so an off-book question is no longer grounded by them", async () => {
    writeFilter({ "app-doc-1": { pages: 200, front: [4], backFrom: 190 } })
    serve([chunk("idx", 195, 0.93), chunk("toc", 4, 0.8), chunk("body", 57, 0.12)])
    const { result, grounded } = await run()
    expect(result.results.map((r) => r.chunkId)).toEqual(["body"])
    expect(grounded).toBe(false)
    // Context and sources are rebuilt from what is left, numbered from 1.
    expect(result.context).toBe("[1] Matematika VIII\n\nisi halaman 57")
    expect(result.sources).toHaveLength(1)
  })

  it("positive control: a body page of the same book passes and stays grounded", async () => {
    writeFilter({ "app-doc-1": { pages: 200, front: [4], backFrom: 190 } })
    serve([chunk("body", 57, 0.95), chunk("idx", 195, 0.9)])
    const { result, grounded } = await run()
    expect(result.results.map((r) => r.chunkId)).toEqual(["body"])
    expect(grounded).toBe(true)
  })

  it("other books and pages before backFrom are untouched; nothing dropped means the server context verbatim", async () => {
    writeFilter({ "app-doc-1": { pages: 200, front: [4], backFrom: 190 } })
    serve([chunk("a", 189, 0.9), chunk("b", 195, 0.9, "other-book")])
    const { result } = await run()
    expect(result.results.map((r) => r.chunkId)).toEqual(["a", "b"])
    expect(result.context).toBe("SERVER-CONTEXT")
  })

  it("no file configured, or the file removed: every page is served (the rollback)", async () => {
    serve([chunk("idx", 195, 0.93)])
    expect((await run()).result.results).toHaveLength(1)
    writeFilter({ "app-doc-1": { pages: 200, front: [], backFrom: 190 } })
    expect((await run()).result.results).toHaveLength(0)
    fs.rmSync(path.join(dir, "pages.json"))
    __resetPageFilterCacheForTests()
    expect((await run()).result.results).toHaveLength(1)
  })

  it("an invalid file is ignored rather than guessed at", async () => {
    fs.writeFileSync(path.join(dir, "pages.json"), "{not json")
    process.env.KB_PAGE_FILTER_FILE = path.join(dir, "pages.json")
    serve([chunk("idx", 195, 0.93)])
    expect((await run()).result.results).toHaveLength(1)
  })
})
