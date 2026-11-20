import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// Grade group "grade8" holds two subject groups. Each test sets the DB rows it needs.
const db = vi.hoisted(() => ({
  groups: [] as Array<{ id: string; parentId: string | null; organizationId: string | null }>,
  links: [] as Array<{ documentId: string; groupId: string; status?: string }>,
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    knowledgeBaseGroup: {
      findMany: async ({ where }: { where: { parentId: { in: string[] }; organizationId: string | null } }) =>
        db.groups.filter((g) => g.parentId && where.parentId.in.includes(g.parentId) && g.organizationId === where.organizationId),
    },
    documentGroup: {
      findMany: async ({ where }: { where: { groupId: { in: string[] }; document?: { status?: string } } }) =>
        db.links.filter((l) => where.groupId.in.includes(l.groupId) && (!where.document?.status || (l.status ?? "ready") === where.document.status)),
    },
  },
}))

import { __resetRemoteRouteCacheForTests } from "@/lib/kb-client/routing"
import { __resetSubtreeRouteCacheForTests } from "@/features/agent-api/subtree-route"
import { retrieveForGroups } from "@/features/agent-api/kb-retrieval"

let dir = ""
let searched: string[][] = []
const realFetch = globalThis.fetch
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kbsub-"))
  fs.writeFileSync(path.join(dir, "routes.json"), JSON.stringify({ version: 1, routes: {
    ipa8: { remoteKbId: "kb-ipa8", enabled: true }, mat8: { remoteKbId: "kb-mat8", enabled: true },
  } }))
  process.env.KB_REMOTE_ROUTES_FILE = path.join(dir, "routes.json")
  process.env.KB_REMOTE_URL = "http://kb.test"
  process.env.KB_REMOTE_API_KEY = "k"
  __resetRemoteRouteCacheForTests({ statIntervalMs: 0 })
  __resetSubtreeRouteCacheForTests()
  db.groups = [
    { id: "ipa8", parentId: "grade8", organizationId: "org" },
    { id: "mat8", parentId: "grade8", organizationId: "org" },
    { id: "empty8", parentId: "grade8", organizationId: "org" },
    { id: "foreign", parentId: "grade8", organizationId: "other-org" },
  ]
  db.links = [
    { documentId: "d-ipa", groupId: "ipa8" }, { documentId: "d-mat", groupId: "mat8" },
    { documentId: "d-ipa", groupId: "grade8" }, { documentId: "d-x", groupId: "foreign" },
  ]
  searched = []
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    searched.push(JSON.parse(String(init.body)).knowledgeBaseIds)
    return new Response(JSON.stringify({ context: "c", chunks: [{ id: "1", content: "x", documentId: "k", documentTitle: "B", page: 1, retrieval: { rerankScore: 0.9 } }], sources: [] }), { status: 200 })
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = realFetch
  fs.rmSync(dir, { recursive: true, force: true })
  for (const k of ["KB_REMOTE_ROUTES_FILE", "KB_REMOTE_URL", "KB_REMOTE_API_KEY"]) delete process.env[k]
})

describe("grade group routed through its subject groups", () => {
  it("a grade group whose books all sit in routed subjects is served by rantai-kb", async () => {
    await retrieveForGroups("q", { groupIds: ["grade8"], organizationId: "org" })
    expect(searched).toEqual([["kb-ipa8", "kb-mat8"]])
  })

  it("never reaches a child group of another organisation", async () => {
    await retrieveForGroups("q", { groupIds: ["grade8"], organizationId: "org" })
    expect(searched.flat()).not.toContain("foreign")
  })

  it("a grade group holding a book no subject holds stays on the old engine", async () => {
    db.links.push({ documentId: "d-own", groupId: "grade8" })
    const engine = vi.fn(async () => ({ context: "", sources: [], results: [], stats: {} }))
    vi.doMock("@/lib/rag", () => ({ smartHybridRetrieve: engine }))
    await retrieveForGroups("q", { groupIds: ["grade8"], organizationId: "org" })
    expect(searched).toEqual([])
    expect(engine).toHaveBeenCalledOnce()
    vi.doUnmock("@/lib/rag")
  })

  it("a child holding only failed ingests (an archive) does not block the switch", async () => {
    db.groups.push({ id: "arsip", parentId: "grade8", organizationId: "org" })
    db.links.push({ documentId: "d-guru", groupId: "arsip", status: "failed" })
    await retrieveForGroups("q", { groupIds: ["grade8"], organizationId: "org" })
    expect(searched).toEqual([["kb-ipa8", "kb-mat8"]])
  })

  it("a subject group that is not routed keeps the whole request on the old engine", async () => {
    db.groups.push({ id: "pjok8", parentId: "grade8", organizationId: "org" })
    db.links.push({ documentId: "d-pjok", groupId: "pjok8" })
    const engine = vi.fn(async () => ({ context: "", sources: [], results: [], stats: {} }))
    vi.doMock("@/lib/rag", () => ({ smartHybridRetrieve: engine }))
    await retrieveForGroups("q", { groupIds: ["grade8"], organizationId: "org" })
    expect(searched).toEqual([])
    vi.doUnmock("@/lib/rag")
  })
})
