import { describe, it, expect } from "vitest"
import { astToPdf } from "@/lib/document-ast/to-pdf"
import type { DocumentAst } from "@/lib/document-ast/schema"

const minimalAst: DocumentAst = {
  meta: { title: "T", pageSize: "letter", orientation: "portrait", font: "Arial", fontSize: 12, showPageNumbers: false },
  body: [{ type: "paragraph", children: [{ type: "text", text: "Hello PDF" }] }],
}

describe("astToPdf", () => {
  it("produces a non-empty Buffer for a minimal AST", async () => {
    const buf = await astToPdf(minimalAst)
    expect(Buffer.isBuffer(buf)).toBe(true)
    expect(buf.length).toBeGreaterThan(500)
  })

  it("buffer starts with PDF magic bytes (%PDF)", async () => {
    const buf = await astToPdf(minimalAst)
    expect(buf[0]).toBe(0x25) // '%'
    expect(buf[1]).toBe(0x50) // 'P'
    expect(buf[2]).toBe(0x44) // 'D'
    expect(buf[3]).toBe(0x46) // 'F'
  })
})
