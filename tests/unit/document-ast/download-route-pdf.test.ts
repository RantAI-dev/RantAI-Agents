// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }))
vi.mock("@/lib/auth", () => ({ auth: authMock }))

const { getArtifactMock } = vi.hoisted(() => ({ getArtifactMock: vi.fn() }))
vi.mock("@/features/conversations/sessions/service", () => ({
  getDashboardChatSessionArtifact: getArtifactMock,
}))

import { GET } from "@/app/api/dashboard/chat/sessions/[id]/artifacts/[artifactId]/download/route"

beforeEach(() => {
  authMock.mockReset()
  getArtifactMock.mockReset()
})

describe("download route — text/document with format=pdf", () => {
  it("returns a PDF buffer when format=pdf", async () => {
    authMock.mockResolvedValue({ user: { id: "u-1" } })
    getArtifactMock.mockResolvedValue({
      id: "a-1",
      title: "doc",
      content: JSON.stringify({
        meta: { title: "T", pageSize: "letter", orientation: "portrait", font: "Arial", fontSize: 12, showPageNumbers: false },
        body: [{ type: "paragraph", children: [{ type: "text", text: "PDF route test" }] }],
      }),
      artifactType: "text/document",
    })
    const req = new Request("https://example.test/?format=pdf")
    const res = await GET(req as Request, {
      params: Promise.resolve({ id: "s-1", artifactId: "a-1" }),
    } as never)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/pdf")
    const body = Buffer.from(await res.arrayBuffer())
    expect(body[0]).toBe(0x25) // '%'
    expect(body[1]).toBe(0x50) // 'P'
    expect(body[2]).toBe(0x44) // 'D'
    expect(body[3]).toBe(0x46) // 'F'
  })
})
