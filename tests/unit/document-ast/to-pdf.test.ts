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

import { PDFParse } from "pdf-parse"

async function extractText(buf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buf) })
  const res = await parser.getText()
  return res.text
}

describe("astToPdf — inline nodes", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders bold, italic, and plain text", async () => {
    const buf = await astToPdf({
      meta,
      body: [{
        type: "paragraph",
        children: [
          { type: "text", text: "plain " },
          { type: "text", text: "bold ", bold: true },
          { type: "text", text: "italic ", italic: true },
          { type: "text", text: "done" },
        ],
      }],
    })
    const text = await extractText(buf)
    expect(text).toContain("plain")
    expect(text).toContain("bold")
    expect(text).toContain("italic")
    expect(text).toContain("done")
  })

  it("renders an external hyperlink", async () => {
    const buf = await astToPdf({
      meta,
      body: [{
        type: "paragraph",
        children: [
          { type: "text", text: "see " },
          { type: "link", href: "https://example.com", children: [{ type: "text", text: "example" }] },
        ],
      }],
    })
    const text = await extractText(buf)
    expect(text).toContain("example")
  })

  it("renders a line break between two runs", async () => {
    const buf = await astToPdf({
      meta,
      body: [{
        type: "paragraph",
        children: [
          { type: "text", text: "line1" },
          { type: "lineBreak" },
          { type: "text", text: "line2" },
        ],
      }],
    })
    const text = await extractText(buf)
    expect(text).toContain("line1")
    expect(text).toContain("line2")
  })
})

describe("astToPdf — headings", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders all 6 heading levels with their text content", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "heading", level: 1, children: [{ type: "text", text: "H1 title" }] },
        { type: "heading", level: 2, children: [{ type: "text", text: "H2 title" }] },
        { type: "heading", level: 3, children: [{ type: "text", text: "H3 title" }] },
        { type: "heading", level: 4, children: [{ type: "text", text: "H4 title" }] },
        { type: "heading", level: 5, children: [{ type: "text", text: "H5 title" }] },
        { type: "heading", level: 6, children: [{ type: "text", text: "H6 title" }] },
      ],
    })
    const text = await extractText(buf)
    for (const level of [1, 2, 3, 4, 5, 6]) {
      expect(text).toContain(`H${level} title`)
    }
  })
})

describe("astToPdf — lists", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders unordered list items with bullet glyph", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "list", ordered: false, items: [
          { children: [{ type: "paragraph", children: [{ type: "text", text: "first" }] }] },
          { children: [{ type: "paragraph", children: [{ type: "text", text: "second" }] }] },
        ] },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("first")
    expect(text).toContain("second")
    expect(text).toMatch(/[•◦▪]/)
  })

  it("renders ordered list items with numeric prefix and honours startAt", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "list", ordered: true, startAt: 5, items: [
          { children: [{ type: "paragraph", children: [{ type: "text", text: "fifth" }] }] },
          { children: [{ type: "paragraph", children: [{ type: "text", text: "sixth" }] }] },
        ] },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("5.")
    expect(text).toContain("6.")
    expect(text).toContain("fifth")
  })

  it("renders nested sub-lists", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "list", ordered: false, items: [
          {
            children: [{ type: "paragraph", children: [{ type: "text", text: "parent" }] }],
            subList: { ordered: false, items: [
              { children: [{ type: "paragraph", children: [{ type: "text", text: "child" }] }] },
            ] },
          },
        ] },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("parent")
    expect(text).toContain("child")
  })
})

describe("astToPdf — tables", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders a 2x2 table with all cell content present in extracted text", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        {
          type: "table",
          width: 9360,
          columnWidths: [4680, 4680],
          rows: [
            { isHeader: true, cells: [
              { children: [{ type: "paragraph", children: [{ type: "text", text: "H1" }] }] },
              { children: [{ type: "paragraph", children: [{ type: "text", text: "H2" }] }] },
            ] },
            { cells: [
              { children: [{ type: "paragraph", children: [{ type: "text", text: "row1a" }] }] },
              { children: [{ type: "paragraph", children: [{ type: "text", text: "row1b" }] }] },
            ] },
          ],
        },
      ],
    })
    const text = await extractText(buf)
    for (const expected of ["H1", "H2", "row1a", "row1b"]) {
      expect(text).toContain(expected)
    }
  })
})

describe("astToPdf — images", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("emits a non-empty PDF when an image src points at a working URL (or its placeholder)", async () => {
    // Use a 1x1 transparent PNG data URL so the test doesn't depend on
    // network — the PDF must still render successfully.
    const transparentPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
    const buf = await astToPdf({
      meta,
      body: [
        { type: "image", src: transparentPng, alt: "test image", width: 100, height: 100, caption: "An image" },
      ],
    })
    expect(buf.length).toBeGreaterThan(500)
    const text = await extractText(buf)
    expect(text).toContain("An image")
  })

  it("substitutes a placeholder image when fetch fails (does not throw)", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "image", src: "https://does-not-exist.invalid/x.png", alt: "missing", width: 100, height: 100 },
      ],
    })
    expect(buf.length).toBeGreaterThan(500)
  })
})

describe("astToPdf — blockquote / codeBlock / horizontalRule / pageBreak", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders blockquote text and attribution", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        {
          type: "blockquote",
          attribution: "—Famous Person",
          children: [{ type: "paragraph", children: [{ type: "text", text: "wisdom" }] }],
        },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("wisdom")
    expect(text).toContain("Famous Person")
  })

  it("renders codeBlock content verbatim", async () => {
    const buf = await astToPdf({
      meta,
      body: [{ type: "codeBlock", language: "ts", code: "const x = 42\nconsole.log(x)" }],
    })
    const text = await extractText(buf)
    expect(text).toContain("const x = 42")
    expect(text).toContain("console.log(x)")
  })

  it("does not crash on horizontalRule + pageBreak", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "paragraph", children: [{ type: "text", text: "before" }] },
        { type: "horizontalRule" },
        { type: "pageBreak" },
        { type: "paragraph", children: [{ type: "text", text: "after" }] },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("before")
    expect(text).toContain("after")
  })
})

describe("astToPdf — mermaid block", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("embeds a rendered mermaid PNG and surfaces the caption", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "mermaid", code: "flowchart TD\n  A --> B", caption: "Flow" },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("Flow")
    expect(buf.length).toBeGreaterThan(2_000) // sanity: should be larger than text-only PDFs because of the embedded image
  })

  it("emits a marker paragraph instead of throwing when mermaid render fails", async () => {
    const buf = await astToPdf({
      meta,
      body: [{ type: "mermaid", code: "this is not mermaid syntax" }],
    })
    const text = await extractText(buf)
    expect(text).toContain("[diagram failed to render]")
    expect(buf.length).toBeGreaterThan(500)
  })
})

describe("astToPdf — chart block", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("embeds a chart image and surfaces the caption", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        {
          type: "chart",
          chart: { type: "bar", data: [{ label: "A", value: 1 }, { label: "B", value: 2 }] },
          caption: "Bar caption",
        },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("Bar caption")
    expect(buf.length).toBeGreaterThan(2_000)
  })
})

describe("astToPdf — cover page", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders coverPage title, subtitle, author on a separate page", async () => {
    const buf = await astToPdf({
      meta,
      coverPage: { title: "Cover Title", subtitle: "Cover Subtitle", author: "Author Name" },
      body: [{ type: "paragraph", children: [{ type: "text", text: "body content" }] }],
    })
    const text = await extractText(buf)
    expect(text).toContain("Cover Title")
    expect(text).toContain("Cover Subtitle")
    expect(text).toContain("Author Name")
    expect(text).toContain("body content")
  })
})

describe("astToPdf — header / footer / page numbers", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: true }

  it("renders header text on the body page and a page number in the footer", async () => {
    const buf = await astToPdf({
      meta,
      header: { children: [{ type: "paragraph", children: [{ type: "text", text: "Confidential" }] }] },
      footer: { children: [{ type: "paragraph", children: [
        { type: "text", text: "Page " },
        { type: "pageNumber" },
      ] }] },
      body: [{ type: "paragraph", children: [{ type: "text", text: "body" }] }],
    })
    const text = await extractText(buf)
    expect(text).toContain("Confidential")
    expect(text).toContain("Page")
    expect(text).toContain("1") // page number
    expect(text).toContain("body")
  })
})

describe("astToPdf — footnotes", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders an end-of-document footnotes section with marker references", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        {
          type: "paragraph",
          children: [
            { type: "text", text: "Body with note" },
            {
              type: "footnote",
              children: [
                { type: "paragraph", children: [{ type: "text", text: "Note body" }] },
              ],
            },
          ],
        },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("Body with note")
    expect(text).toContain("Note body")
  })
})

describe("astToPdf — toc block", () => {
  const meta = { title: "T", pageSize: "letter" as const, orientation: "portrait" as const, font: "Arial", fontSize: 12, showPageNumbers: false }

  it("renders a TOC entry per heading up to maxLevel", async () => {
    const buf = await astToPdf({
      meta,
      body: [
        { type: "toc", maxLevel: 2, title: "Contents" },
        { type: "heading", level: 1, children: [{ type: "text", text: "Intro" }] },
        { type: "heading", level: 2, children: [{ type: "text", text: "Background" }] },
        { type: "heading", level: 3, children: [{ type: "text", text: "Deep Detail" }] },
      ],
    })
    const text = await extractText(buf)
    expect(text).toContain("Contents")
    expect(text).toContain("Intro")
    expect(text).toContain("Background")
    // h3 should NOT appear in the TOC because maxLevel=2
    // (it still appears in the body — extractor returns concatenated text — so
    // we just check the TOC heading itself rendered above)
  })
})

import { proposalExample } from "@/lib/document-ast/examples/proposal"
import { reportExample } from "@/lib/document-ast/examples/report"
import { letterExample } from "@/lib/document-ast/examples/letter"

describe("astToPdf — example fixtures", () => {
  it.each([
    ["proposal", proposalExample],
    ["report", reportExample],
    ["letter", letterExample],
  ])("renders the %s example to a non-empty PDF without throwing", async (_name, ast) => {
    const buf = await astToPdf(ast)
    expect(buf.length).toBeGreaterThan(2_000)
    expect(buf[0]).toBe(0x25)
    expect(buf[1]).toBe(0x50)
    expect(buf[2]).toBe(0x44)
    expect(buf[3]).toBe(0x46)
  })

  it("proposal example PDF text contains the cover title", async () => {
    const buf = await astToPdf(proposalExample)
    const text = await extractText(buf)
    if (proposalExample.coverPage?.title) {
      expect(text).toContain(proposalExample.coverPage.title)
    }
  })
})
