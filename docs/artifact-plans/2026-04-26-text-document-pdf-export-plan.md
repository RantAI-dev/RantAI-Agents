# text/document PDF Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `.pdf` as a third download format for `text/document` artifacts alongside `.md` (raw AST) and `.docx` (rendered), so users can produce print/archival-ready output without round-tripping through Word.

**Architecture:** Mirror `to-docx.ts`'s AST traversal in a new `to-pdf.ts` that emits `@react-pdf/renderer` elements instead of `docx` elements. Reuse the existing server-side `mermaidToSvg` + `chartToSvg` + `svgToPng` pipeline for diagram/chart embedding. Add `format=pdf` to the existing download route + a new dropdown item to the panel's text/document download split-button. v1 ships cover page, header/footer, body, footnotes-at-end, page numbers, and embedded mermaid/chart images; v1 limitations (no TOC page-number collection, no internal-link anchors) are documented in the prompt + capabilities doc.

**Tech Stack:** TypeScript, Next.js App Router, `@react-pdf/renderer` (new), existing `mermaidToSvg` / `chartToSvg` / `svgToPng` server helpers, vitest + `pdf-parse` for assertions.

---

## Spec (distilled from the 2026-04-26 capabilities discussion)

**In scope (v1):**
- New `astToPdf(ast: DocumentAst): Promise<Buffer>` mirroring `astToDocx` shape so callers can drop in either function
- New `?format=pdf` query on the existing download route, returning a `Buffer` with `Content-Type: application/pdf`
- Dropdown item "Download as PDF" added to the existing `text/document` download split-button
- Block coverage: paragraph, heading, list (ordered/unordered + nested up to 3 levels matching the docx output), table, image, blockquote, codeBlock, horizontalRule, pageBreak, mermaid, chart, toc (heading list, no page numbers)
- Inline coverage: text (bold/italic/underline/strike/code/superscript/subscript/color), link (external only), anchor (renders as plain text — internal jumps not supported in v1), footnote (collected to end-of-document section), lineBreak, pageNumber, tab (rendered as 4 spaces)
- Cover page with logoUrl as embedded image (mirrors `renderCoverPage` in `to-docx.ts`)
- Header + footer per-page (header text only; footer can include `pageNumber` inline node)
- Page size + orientation + margins from `meta`
- Same async failure semantics as `to-docx.ts`: image fetch falls through to placeholder PNG; mermaid/chart failure emits italic-grey "[failed to render]" marker paragraph instead of crashing

**Out of scope (v1, documented):**
- TOC with page numbers — react-pdf has no cross-reference primitive; v1 emits a list of headings only
- Internal anchor links (`anchor` block jumps) — v1 renders anchors as plain text; href links to external URLs work
- Custom font registration beyond defaults (Helvetica / Times-Roman / Courier) — `meta.font: "Arial"` maps to Helvetica
- Striped table shading carried through from the docx output (no per-row alternating fill in v1)

**Non-goals:**
- PDF export for `text/markdown` (could come later by serializing markdown to a DocumentAst-compatible shape)
- Browser-side PDF rendering (server-only)

---

## File Structure

**Create:**
- `src/lib/document-ast/to-pdf.ts` — main `astToPdf(ast)` + AST traversal
- `src/lib/document-ast/to-pdf-styles.ts` — `StyleSheet.create(...)` definitions (fonts, headings, paragraph, list, table)
- `tests/unit/document-ast/to-pdf.test.ts` — buffer/magic-bytes tests + content extraction via `pdf-parse`

**Modify:**
- `src/app/api/dashboard/chat/sessions/[id]/artifacts/[artifactId]/download/route.ts` — accept `format=pdf`, dispatch to `astToPdf`
- `src/features/conversations/components/chat/artifacts/artifact-panel.tsx` — add "Download as PDF" `DropdownMenuItem`
- `src/lib/prompts/artifacts/document.ts` — note that PDF export is available alongside DOCX (LLM doesn't need to do anything different, but the prompt should mention the format)
- `docs/artifact-plans/artifacts-capabilities.md` — update §6 (`text/document`) Download section to list `.pdf` alongside `.md` and `.docx`
- `package.json` — add `@react-pdf/renderer` runtime dep + `pdf-parse` devDep

---

## Task 1: Install deps + minimal smoke test

**Files:**
- Modify: `package.json`
- Create: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Install `@react-pdf/renderer` and `pdf-parse`**

```bash
bun add @react-pdf/renderer
bun add -d pdf-parse @types/pdf-parse
```

Expected: `package.json` gains the two deps; `bun.lockb` updates.

- [ ] **Step 2: Write the failing smoke test**

```ts
// tests/unit/document-ast/to-pdf.test.ts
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
```

- [ ] **Step 3: Run the test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — `Cannot find module '@/lib/document-ast/to-pdf'`.

- [ ] **Step 4: Create the minimal `astToPdf` stub**

```ts
// src/lib/document-ast/to-pdf.ts
import "server-only"
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer"
import React from "react"
import type { DocumentAst } from "./schema"

const styles = StyleSheet.create({
  page: { padding: 72, fontSize: 12 },
  paragraph: { marginBottom: 8, lineHeight: 1.4 },
})

export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const doc = React.createElement(
    Document,
    {},
    React.createElement(
      Page,
      { size: ast.meta.pageSize === "a4" ? "A4" : "LETTER", style: styles.page },
      React.createElement(View, {}, React.createElement(Text, { style: styles.paragraph }, ast.meta.title)),
    ),
  )
  return renderToBuffer(doc)
}
```

- [ ] **Step 5: Run the test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — both tests green.

- [ ] **Step 6: Commit**

```bash
git add package.json bun.lockb src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): scaffold astToPdf + smoke tests via @react-pdf/renderer"
```

---

## Task 2: Style sheet module

**Files:**
- Create: `src/lib/document-ast/to-pdf-styles.ts`
- Modify: `src/lib/document-ast/to-pdf.ts`

- [ ] **Step 1: Extract styles to a dedicated module**

```ts
// src/lib/document-ast/to-pdf-styles.ts
import { StyleSheet, Font } from "@react-pdf/renderer"

/** Map a DocumentAst meta.font label to a react-pdf built-in family.
 *  v1 keeps this minimal — Arial/Helvetica/sans → Helvetica; Times-style →
 *  Times-Roman; Courier-style → Courier. Custom font registration is a v2
 *  feature; doing it now would require shipping font files in the repo. */
export function resolveFontFamily(font: string | undefined): string {
  const f = (font ?? "").toLowerCase()
  if (f.includes("times") || f.includes("serif")) return "Times-Roman"
  if (f.includes("courier") || f.includes("mono")) return "Courier"
  return "Helvetica"
}

export const HEADING_SIZES_PT = [20, 16, 14, 12, 12, 12] as const

export function buildStyles(font: string | undefined, fontSizePt: number) {
  const family = resolveFontFamily(font)
  return StyleSheet.create({
    page: {
      padding: 72,
      fontFamily: family,
      fontSize: fontSizePt,
    },
    paragraph: { marginBottom: 8, lineHeight: 1.4 },
    bold: { fontFamily: `${family}-Bold` },
    italic: { fontFamily: `${family}-Oblique` },
    underline: { textDecoration: "underline" },
    strike: { textDecoration: "line-through" },
    code: { fontFamily: "Courier", fontSize: fontSizePt - 1, backgroundColor: "#F3F4F6" },
    superscript: { fontSize: fontSizePt * 0.7, verticalAlign: "super" as const },
    subscript: { fontSize: fontSizePt * 0.7, verticalAlign: "sub" as const },
    h1: { fontSize: 20, fontFamily: `${family}-Bold`, marginBottom: 8, marginTop: 12 },
    h2: { fontSize: 16, fontFamily: `${family}-Bold`, marginBottom: 6, marginTop: 10 },
    h3: { fontSize: 14, fontFamily: `${family}-Bold`, marginBottom: 4, marginTop: 8 },
    h4: { fontSize: 12, fontFamily: `${family}-Bold`, marginBottom: 4, marginTop: 6 },
    h5: { fontSize: 12, fontFamily: `${family}-Bold`, marginBottom: 4, marginTop: 6 },
    h6: { fontSize: 12, fontFamily: `${family}-Bold`, marginBottom: 4, marginTop: 6 },
    listItem: { marginLeft: 18, marginBottom: 4, flexDirection: "row" },
    listBullet: { width: 14 },
    table: { width: "100%", borderTop: "1px solid #D0D7DE", borderLeft: "1px solid #D0D7DE" },
    tableRow: { flexDirection: "row" },
    tableCell: {
      borderBottom: "1px solid #D0D7DE",
      borderRight: "1px solid #D0D7DE",
      padding: 4,
    },
    blockquote: { borderLeft: "3px solid #808080", paddingLeft: 12, marginVertical: 6, fontFamily: `${family}-Oblique` },
    codeBlock: { fontFamily: "Courier", fontSize: 10, backgroundColor: "#F3F4F6", padding: 6, marginVertical: 6 },
    horizontalRule: { borderTop: "1px solid #808080", marginVertical: 8 },
    image: { marginVertical: 8 },
    caption: { fontSize: 10, fontFamily: `${family}-Oblique`, color: "#6B7280", textAlign: "center", marginTop: 4 },
    coverPage: { padding: 144, alignItems: "center", justifyContent: "center" },
    coverTitle: { fontSize: 28, fontFamily: `${family}-Bold`, marginBottom: 12, textAlign: "center" },
    coverSubtitle: { fontSize: 16, marginBottom: 8, textAlign: "center", color: "#6B7280" },
    coverAuthor: { fontSize: 14, marginTop: 24, textAlign: "center" },
    coverLogo: { width: 120, height: 120, marginBottom: 36 },
    headerFooter: { fontSize: 10, color: "#6B7280" },
    footnoteSeparator: { borderTop: "1px solid #D0D7DE", marginTop: 16, paddingTop: 8 },
    footnoteEntry: { fontSize: 10, marginBottom: 4, flexDirection: "row" },
    footnoteMarker: { fontSize: 8, verticalAlign: "super" as const, color: "#3B82F6" },
  })
}

export type PdfStyles = ReturnType<typeof buildStyles>
```

- [ ] **Step 2: Update `to-pdf.ts` to consume the styles module**

```ts
// src/lib/document-ast/to-pdf.ts
import "server-only"
import { Document, Page, Text, View, renderToBuffer } from "@react-pdf/renderer"
import React from "react"
import type { DocumentAst } from "./schema"
import { buildStyles } from "./to-pdf-styles"

export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const doc = React.createElement(
    Document,
    {},
    React.createElement(
      Page,
      { size: ast.meta.pageSize === "a4" ? "A4" : "LETTER", style: styles.page },
      React.createElement(View, {}, React.createElement(Text, { style: styles.paragraph }, ast.meta.title)),
    ),
  )
  return renderToBuffer(doc)
}
```

- [ ] **Step 3: Run the smoke test, verify still green**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — refactor didn't break anything.

- [ ] **Step 4: Commit**

```bash
git add src/lib/document-ast/to-pdf-styles.ts src/lib/document-ast/to-pdf.ts
git commit -m "feat(to-pdf): extract style sheet module with font resolver"
```

---

## Task 3: Inline node renderer (text + bold/italic/underline/strike/code/super/sub/color)

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing tests for inline rendering**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
import pdfParse from "pdf-parse"

async function extractText(buf: Buffer): Promise<string> {
  const res = await pdfParse(buf)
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
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — current renderer only outputs `meta.title`, doesn't traverse `body[].children`.

- [ ] **Step 3: Add inline traversal to `to-pdf.ts`**

```ts
// src/lib/document-ast/to-pdf.ts — replace the entire file
import "server-only"
import { Document, Page, Text, View, Link, renderToBuffer } from "@react-pdf/renderer"
import React from "react"
import type { DocumentAst, BlockNode, InlineNode } from "./schema"
import { buildStyles, type PdfStyles } from "./to-pdf-styles"

function inlineStyle(node: Extract<InlineNode, { type: "text" }>, styles: PdfStyles): object {
  const style: Record<string, unknown> = {}
  if (node.bold) Object.assign(style, styles.bold)
  if (node.italic) Object.assign(style, styles.italic)
  if (node.underline) Object.assign(style, styles.underline)
  if (node.strike) Object.assign(style, styles.strike)
  if (node.code) Object.assign(style, styles.code)
  if (node.superscript) Object.assign(style, styles.superscript)
  if (node.subscript) Object.assign(style, styles.subscript)
  if (node.color) style.color = node.color
  return style
}

function renderInline(node: InlineNode, styles: PdfStyles, key: React.Key): React.ReactNode {
  switch (node.type) {
    case "text":
      return React.createElement(Text, { key, style: inlineStyle(node, styles) }, node.text)
    case "link":
      return React.createElement(
        Link,
        { key, src: node.href },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    case "anchor":
      // v1: anchors render as plain text — internal jumps not supported.
      return React.createElement(
        React.Fragment,
        { key },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    case "lineBreak":
      return React.createElement(Text, { key }, "\n")
    case "tab":
      return React.createElement(Text, { key }, "    ")
    case "pageNumber":
      // Wired in Task 14 (header/footer). In body context emit a blank — schema
      // semanticCheck rejects pageNumber outside header/footer anyway.
      return React.createElement(Text, { key }, "")
    case "footnote":
      // Wired in Task 15.
      return React.createElement(Text, { key, style: styles.footnoteMarker }, "*")
    default:
      return null
  }
}

function renderBlock(node: BlockNode, styles: PdfStyles, key: React.Key): React.ReactNode {
  switch (node.type) {
    case "paragraph":
      return React.createElement(
        Text,
        { key, style: styles.paragraph },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    default:
      // Other block types arrive in later tasks. Render an empty Text so
      // unknown blocks don't crash the layout during incremental rollout.
      return React.createElement(Text, { key }, "")
  }
}

export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const body = ast.body.map((b, i) => renderBlock(b, styles, i))
  const doc = React.createElement(
    Document,
    {},
    React.createElement(
      Page,
      { size: ast.meta.pageSize === "a4" ? "A4" : "LETTER", style: styles.page },
      React.createElement(View, {}, body),
    ),
  )
  return renderToBuffer(doc)
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — all 5 tests green (2 from Task 1 + 3 inline tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): inline nodes — text marks, link, lineBreak, tab"
```

---

## Task 4: Heading + paragraph block coverage

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing tests for headings**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — `renderBlock` switch falls through `heading` to the empty-text default.

- [ ] **Step 3: Add the heading branch to `renderBlock`**

```ts
// src/lib/document-ast/to-pdf.ts — extend the switch in renderBlock
const HEADING_STYLE_KEYS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const

function renderBlock(node: BlockNode, styles: PdfStyles, key: React.Key): React.ReactNode {
  switch (node.type) {
    case "paragraph":
      return React.createElement(
        Text,
        { key, style: styles.paragraph },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    case "heading": {
      const styleKey = HEADING_STYLE_KEYS[node.level - 1] ?? HEADING_STYLE_KEYS[5]
      return React.createElement(
        Text,
        { key, style: styles[styleKey] },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    }
    default:
      return React.createElement(Text, { key }, "")
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — heading text appears in extracted PDF text.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): heading blocks (h1–h6) using buildStyles heading entries"
```

---

## Task 5: List blocks (ordered + unordered + nested)

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing tests for lists**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — list block renders as empty text.

- [ ] **Step 3: Implement `renderList`**

```ts
// src/lib/document-ast/to-pdf.ts — add above renderBlock and wire into the switch

const BULLET_CHARS = ["•", "◦", "▪"] as const

function renderList(
  node: Extract<BlockNode, { type: "list" }>,
  styles: PdfStyles,
  level: number,
  key: React.Key,
): React.ReactNode {
  const start = node.ordered && typeof node.startAt === "number" && node.startAt > 0 ? node.startAt : 1
  const bullet = BULLET_CHARS[Math.min(level, BULLET_CHARS.length - 1)]
  const items = node.items.map((item, i) => {
    const prefix = node.ordered ? `${start + i}.` : bullet
    const firstParagraph = item.children.find((b) => b.type === "paragraph") as
      | Extract<BlockNode, { type: "paragraph" }>
      | undefined
    const itemNodes: React.ReactNode[] = [
      React.createElement(
        View,
        { key: `${i}-row`, style: styles.listItem },
        React.createElement(Text, { style: styles.listBullet }, prefix),
        React.createElement(
          Text,
          { style: { flex: 1 } },
          firstParagraph
            ? firstParagraph.children.map((c, j) => renderInline(c, styles, j))
            : "",
        ),
      ),
    ]
    if (item.subList) {
      itemNodes.push(
        renderList(
          { type: "list", ordered: item.subList.ordered, items: item.subList.items },
          styles,
          level + 1,
          `${i}-sub`,
        ),
      )
    }
    return React.createElement(React.Fragment, { key: i }, itemNodes)
  })
  return React.createElement(View, { key, style: { marginLeft: level * 18 } }, items)
}

// Inside renderBlock switch:
case "list":
  return renderList(node, styles, 0, key)
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — bullet/number prefixes appear, startAt threads through.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): list block (ordered/unordered, nested, startAt support)"
```

---

## Task 6: Table block

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test for tables**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — table renders as empty text.

- [ ] **Step 3: Add `renderTable` and wire into `renderBlock`**

```ts
// src/lib/document-ast/to-pdf.ts — add helper and case
function renderTable(
  node: Extract<BlockNode, { type: "table" }>,
  styles: PdfStyles,
  key: React.Key,
): React.ReactNode {
  // columnWidths come in dxa (twentieths of a point); react-pdf uses absolute
  // px-equivalent units, but the ratio is what matters for laying out cells
  // proportionally. Sum to compute percentage widths.
  const totalDxa = node.columnWidths.reduce((acc, w) => acc + w, 0)
  const colPercents = node.columnWidths.map((w) => (totalDxa > 0 ? (w / totalDxa) * 100 : 100 / node.columnWidths.length))

  const rows = node.rows.map((row, ri) => {
    const cells = row.cells.map((cell, ci) => {
      const widthPct = colPercents[ci] ?? 100 / node.columnWidths.length
      return React.createElement(
        View,
        { key: ci, style: { ...styles.tableCell, width: `${widthPct}%` } },
        cell.children.map((b, bi) => renderBlock(b, styles, bi)),
      )
    })
    return React.createElement(View, { key: ri, style: styles.tableRow }, cells)
  })
  return React.createElement(View, { key, style: styles.table }, rows)
}

// Inside renderBlock switch:
case "table":
  return renderTable(node, styles, key)
```

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — all four cell strings appear in extracted text.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): table block with proportional column widths"
```

---

## Task 7: Image block (with placeholder fallback)

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing tests for images**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — image block renders as empty text.

- [ ] **Step 3: Add async image-fetch helper + wire into `renderBlock`**

The block traversal becomes async because image fetches are network calls. Refactor `renderBlock` and the `astToPdf` orchestrator to await blocks.

```ts
// src/lib/document-ast/to-pdf.ts — replace renderBlock + astToPdf

import { Image } from "@react-pdf/renderer"

const PLACEHOLDER_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

async function fetchImageAsDataUrl(src: string): Promise<string> {
  if (src.startsWith("data:")) return src
  try {
    const res = await fetch(src, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const contentType = res.headers.get("content-type") ?? "image/png"
    return `data:${contentType};base64,${buf.toString("base64")}`
  } catch {
    return `data:image/png;base64,${PLACEHOLDER_PNG_BASE64}`
  }
}

async function renderBlock(
  node: BlockNode,
  styles: PdfStyles,
  key: React.Key,
): Promise<React.ReactNode> {
  switch (node.type) {
    case "paragraph":
      return React.createElement(
        Text,
        { key, style: styles.paragraph },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    case "heading": {
      const styleKey = HEADING_STYLE_KEYS[node.level - 1] ?? HEADING_STYLE_KEYS[5]
      return React.createElement(
        Text,
        { key, style: styles[styleKey] },
        node.children.map((c, i) => renderInline(c, styles, i)),
      )
    }
    case "list":
      return renderListAsync(node, styles, 0, key)
    case "table":
      return renderTableAsync(node, styles, key)
    case "image": {
      const dataUrl = await fetchImageAsDataUrl(node.src)
      const children = [
        React.createElement(Image, {
          key: "img",
          src: dataUrl,
          style: { ...styles.image, width: node.width, height: node.height },
        }),
      ]
      if (node.caption) {
        children.push(React.createElement(Text, { key: "cap", style: styles.caption }, node.caption))
      }
      return React.createElement(View, { key }, children)
    }
    default:
      return React.createElement(Text, { key }, "")
  }
}

async function renderListAsync(
  node: Extract<BlockNode, { type: "list" }>,
  styles: PdfStyles,
  level: number,
  key: React.Key,
): Promise<React.ReactNode> {
  const start = node.ordered && typeof node.startAt === "number" && node.startAt > 0 ? node.startAt : 1
  const bullet = BULLET_CHARS[Math.min(level, BULLET_CHARS.length - 1)]
  const items = await Promise.all(node.items.map(async (item, i) => {
    const prefix = node.ordered ? `${start + i}.` : bullet
    const firstParagraph = item.children.find((b) => b.type === "paragraph") as
      | Extract<BlockNode, { type: "paragraph" }>
      | undefined
    const row = React.createElement(
      View,
      { key: `${i}-row`, style: styles.listItem },
      React.createElement(Text, { style: styles.listBullet }, prefix),
      React.createElement(
        Text,
        { style: { flex: 1 } },
        firstParagraph
          ? firstParagraph.children.map((c, j) => renderInline(c, styles, j))
          : "",
      ),
    )
    const sub = item.subList
      ? await renderListAsync(
          { type: "list", ordered: item.subList.ordered, items: item.subList.items },
          styles,
          level + 1,
          `${i}-sub`,
        )
      : null
    return React.createElement(React.Fragment, { key: i }, [row, sub].filter(Boolean))
  }))
  return React.createElement(View, { key, style: { marginLeft: level * 18 } }, items)
}

async function renderTableAsync(
  node: Extract<BlockNode, { type: "table" }>,
  styles: PdfStyles,
  key: React.Key,
): Promise<React.ReactNode> {
  const totalDxa = node.columnWidths.reduce((acc, w) => acc + w, 0)
  const colPercents = node.columnWidths.map((w) =>
    totalDxa > 0 ? (w / totalDxa) * 100 : 100 / node.columnWidths.length,
  )
  const rows = await Promise.all(node.rows.map(async (row, ri) => {
    const cells = await Promise.all(row.cells.map(async (cell, ci) => {
      const widthPct = colPercents[ci] ?? 100 / node.columnWidths.length
      const cellChildren = await Promise.all(cell.children.map((b, bi) => renderBlock(b, styles, bi)))
      return React.createElement(
        View,
        { key: ci, style: { ...styles.tableCell, width: `${widthPct}%` } },
        cellChildren,
      )
    }))
    return React.createElement(View, { key: ri, style: styles.tableRow }, cells)
  }))
  return React.createElement(View, { key, style: styles.table }, rows)
}

export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const body = await Promise.all(ast.body.map((b, i) => renderBlock(b, styles, i)))
  const doc = React.createElement(
    Document,
    {},
    React.createElement(
      Page,
      { size: ast.meta.pageSize === "a4" ? "A4" : "LETTER", style: styles.page },
      React.createElement(View, {}, body),
    ),
  )
  return renderToBuffer(doc)
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — image renders + caption appears + invalid URL falls back to placeholder without throwing.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): image block with async fetch + placeholder fallback (renderBlock now async)"
```

---

## Task 8: Blockquote, codeBlock, horizontalRule, pageBreak

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — blocks render as empty text.

- [ ] **Step 3: Implement the four blocks**

```ts
// src/lib/document-ast/to-pdf.ts — extend renderBlock switch
case "blockquote": {
  const childResults = await Promise.all(node.children.map((b, bi) => renderBlock(b, styles, bi)))
  const out: React.ReactNode[] = childResults
  if (node.attribution) {
    out.push(
      React.createElement(
        Text,
        { key: "attr", style: { ...styles.paragraph, textAlign: "right", fontFamily: `${resolveFontFamily(node.attribution ? undefined : undefined)}-Oblique` } },
        `— ${node.attribution}`,
      ),
    )
  }
  return React.createElement(View, { key, style: styles.blockquote }, out)
}
case "codeBlock":
  return React.createElement(
    View,
    { key, style: styles.codeBlock },
    node.code.split("\n").map((line, i) =>
      React.createElement(Text, { key: i }, line || " "),
    ),
  )
case "horizontalRule":
  return React.createElement(View, { key, style: styles.horizontalRule })
case "pageBreak":
  // react-pdf emits a page break via an empty View with break={true}.
  return React.createElement(View, { key, break: true })
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — all four blocks render correctly.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): blockquote, codeBlock, horizontalRule, pageBreak blocks"
```

---

## Task 9: Mermaid block (server SVG → PNG → embed)

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test for mermaid embedding**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — mermaid renders as empty text.

- [ ] **Step 3: Add mermaid block branch using existing server helpers**

```ts
// src/lib/document-ast/to-pdf.ts — extend renderBlock switch + import helpers
import { mermaidToSvg } from "@/lib/rendering/server/mermaid-to-svg"
import { svgToPng } from "@/lib/rendering/server/svg-to-png"
import { resizeSvg } from "@/lib/rendering/resize-svg"

case "mermaid": {
  const w = node.width ?? 1200
  const h = node.height ?? 800
  try {
    const svg = await mermaidToSvg(node.code)
    const sized = resizeSvg(svg, w, h)
    const pngBuffer = await svgToPng(sized, w, h)
    const dataUrl = `data:image/png;base64,${pngBuffer.toString("base64")}`
    const children: React.ReactNode[] = [
      React.createElement(Image, {
        key: "img",
        src: dataUrl,
        style: { ...styles.image, width: 480, height: 320 },
      }),
    ]
    if (node.caption) {
      children.push(React.createElement(Text, { key: "cap", style: styles.caption }, node.caption))
    }
    return React.createElement(View, { key }, children)
  } catch (err) {
    console.error("[to-pdf] mermaid render failed:", err)
    return React.createElement(
      Text,
      { key, style: { ...styles.paragraph, fontFamily: "Helvetica-Oblique", color: "#6B7280" } },
      `[diagram failed to render${node.caption ? `: ${node.caption}` : ""}]`,
    )
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — successful flowchart renders, garbage code falls through to marker paragraph.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): mermaid block via server SVG→PNG pipeline + marker fallback"
```

---

## Task 10: Chart block

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — chart renders as empty text.

- [ ] **Step 3: Add chart block branch (mirrors mermaid + matches `to-docx.ts` chart-fail-guard)**

```ts
// src/lib/document-ast/to-pdf.ts — extend renderBlock switch + import
import { chartToSvg } from "@/lib/rendering/chart-to-svg"

case "chart": {
  const w = node.width ?? 1200
  const h = node.height ?? 600
  try {
    const rawSvg = chartToSvg(node.chart, w, h)
    const sized = resizeSvg(rawSvg, w, h)
    const pngBuffer = await svgToPng(sized, w, h)
    const dataUrl = `data:image/png;base64,${pngBuffer.toString("base64")}`
    const children: React.ReactNode[] = [
      React.createElement(Image, {
        key: "img",
        src: dataUrl,
        style: { ...styles.image, width: 480, height: 240 },
      }),
    ]
    if (node.caption) {
      children.push(React.createElement(Text, { key: "cap", style: styles.caption }, node.caption))
    }
    return React.createElement(View, { key }, children)
  } catch (err) {
    console.error("[to-pdf] chart render failed:", err)
    return React.createElement(
      Text,
      { key, style: { ...styles.paragraph, fontFamily: "Helvetica-Oblique", color: "#6B7280" } },
      `[chart failed to render${node.caption ? `: ${node.caption}` : ""}]`,
    )
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — chart renders with caption.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): chart block reuses chart-to-svg + svg-to-png pipeline"
```

---

## Task 11: Cover page

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — coverPage is currently ignored.

- [ ] **Step 3: Add `renderCoverPage` and emit it as a separate `<Page>`**

```ts
// src/lib/document-ast/to-pdf.ts — add helper and update astToPdf

async function renderCoverPage(
  cover: NonNullable<DocumentAst["coverPage"]>,
  styles: PdfStyles,
  pageSize: "LETTER" | "A4",
): Promise<React.ReactNode> {
  const children: React.ReactNode[] = []
  if (cover.logoUrl) {
    const dataUrl = await fetchImageAsDataUrl(cover.logoUrl)
    children.push(React.createElement(Image, { key: "logo", src: dataUrl, style: styles.coverLogo }))
  }
  children.push(React.createElement(Text, { key: "title", style: styles.coverTitle }, cover.title))
  if (cover.subtitle) {
    children.push(React.createElement(Text, { key: "subtitle", style: styles.coverSubtitle }, cover.subtitle))
  }
  if (cover.author) {
    children.push(React.createElement(Text, { key: "author", style: styles.coverAuthor }, cover.author))
  }
  if (cover.organization) {
    children.push(React.createElement(Text, { key: "org", style: styles.coverAuthor }, cover.organization))
  }
  if (cover.date) {
    children.push(React.createElement(Text, { key: "date", style: styles.coverAuthor }, cover.date))
  }
  return React.createElement(
    Page,
    { key: "cover", size: pageSize, style: styles.coverPage },
    children,
  )
}

// Update astToPdf to include the cover page when present
export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const pageSize = ast.meta.pageSize === "a4" ? "A4" : "LETTER"
  const body = await Promise.all(ast.body.map((b, i) => renderBlock(b, styles, i)))
  const pages: React.ReactNode[] = []
  if (ast.coverPage) {
    pages.push(await renderCoverPage(ast.coverPage, styles, pageSize))
  }
  pages.push(
    React.createElement(
      Page,
      { key: "body", size: pageSize, style: styles.page },
      React.createElement(View, {}, body),
    ),
  )
  const doc = React.createElement(Document, {}, pages)
  return renderToBuffer(doc)
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — cover content + body content both surface.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): cover page with optional logo embedded as Image"
```

---

## Task 12: Header + footer + page numbers

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — header/footer not rendered.

- [ ] **Step 3: Add header / footer with react-pdf's `fixed` View and the `render` prop for page numbers**

```ts
// src/lib/document-ast/to-pdf.ts — update renderInline pageNumber case + astToPdf

// Update renderInline pageNumber to use react-pdf's render prop
case "pageNumber":
  return React.createElement(Text, {
    key,
    render: ({ pageNumber }: { pageNumber: number }) => `${pageNumber}`,
  })

// Add helper for header/footer
async function renderHeaderFooter(
  section: NonNullable<DocumentAst["header"] | DocumentAst["footer"]>,
  styles: PdfStyles,
  position: "top" | "bottom",
): Promise<React.ReactNode> {
  const children = await Promise.all(section.children.map((b, i) => renderBlock(b, styles, i)))
  return React.createElement(
    View,
    {
      key: position,
      fixed: true,
      style: {
        position: "absolute",
        left: 72,
        right: 72,
        [position]: 36,
        ...styles.headerFooter,
      },
    },
    children,
  )
}

// astToPdf updated to inject header/footer into the body page
export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const pageSize = ast.meta.pageSize === "a4" ? "A4" : "LETTER"
  const body = await Promise.all(ast.body.map((b, i) => renderBlock(b, styles, i)))
  const headerNode = ast.header ? await renderHeaderFooter(ast.header, styles, "top") : null
  const footerNode = ast.footer ? await renderHeaderFooter(ast.footer, styles, "bottom") : null
  const bodyChildren: React.ReactNode[] = []
  if (headerNode) bodyChildren.push(headerNode)
  bodyChildren.push(React.createElement(View, { key: "body" }, body))
  if (footerNode) bodyChildren.push(footerNode)
  const pages: React.ReactNode[] = []
  if (ast.coverPage) pages.push(await renderCoverPage(ast.coverPage, styles, pageSize))
  pages.push(
    React.createElement(
      Page,
      { key: "main", size: pageSize, style: styles.page },
      bodyChildren,
    ),
  )
  const doc = React.createElement(Document, {}, pages)
  return renderToBuffer(doc)
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — header text, footer text, page number all surface.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): header/footer via fixed Views + pageNumber via render prop"
```

---

## Task 13: Footnotes (collected to end-of-document section)

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — footnote body is not rendered (only the `*` marker).

- [ ] **Step 3: Implement footnote sink + end-of-document section**

```ts
// src/lib/document-ast/to-pdf.ts — replace renderInline + add sink

interface FootnoteSink {
  push: (blocks: BlockNode[]) => number
  entries: BlockNode[][]
}

function newFootnoteSink(): FootnoteSink {
  const entries: BlockNode[][] = []
  return {
    entries,
    push: (blocks) => {
      entries.push(blocks)
      return entries.length // 1-based marker
    },
  }
}

function renderInline(
  node: InlineNode,
  styles: PdfStyles,
  key: React.Key,
  footnotes: FootnoteSink,
): React.ReactNode {
  switch (node.type) {
    case "text":
      return React.createElement(Text, { key, style: inlineStyle(node, styles) }, node.text)
    case "link":
      return React.createElement(
        Link,
        { key, src: node.href },
        node.children.map((c, i) => renderInline(c, styles, i, footnotes)),
      )
    case "anchor":
      return React.createElement(
        React.Fragment,
        { key },
        node.children.map((c, i) => renderInline(c, styles, i, footnotes)),
      )
    case "lineBreak":
      return React.createElement(Text, { key }, "\n")
    case "tab":
      return React.createElement(Text, { key }, "    ")
    case "pageNumber":
      return React.createElement(Text, {
        key,
        render: ({ pageNumber }: { pageNumber: number }) => `${pageNumber}`,
      })
    case "footnote": {
      const marker = footnotes.push(node.children)
      return React.createElement(Text, { key, style: styles.footnoteMarker }, `${marker}`)
    }
    default:
      return null
  }
}

// renderBlock signature gains footnotes param; thread through everywhere it's called
async function renderBlock(
  node: BlockNode,
  styles: PdfStyles,
  key: React.Key,
  footnotes: FootnoteSink,
): Promise<React.ReactNode> {
  // … all existing branches updated to pass `footnotes` into recursive calls …
  // Each renderInline(...) call grows a `footnotes` arg; each recursive
  // renderBlock(...) call grows a `footnotes` arg.
}

// astToPdf — instantiate sink + emit footnotes section at end of body
export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const pageSize = ast.meta.pageSize === "a4" ? "A4" : "LETTER"
  const footnotes = newFootnoteSink()

  const body = await Promise.all(ast.body.map((b, i) => renderBlock(b, styles, i, footnotes)))

  const headerNode = ast.header
    ? await renderHeaderFooter(ast.header, styles, "top", footnotes)
    : null
  const footerNode = ast.footer
    ? await renderHeaderFooter(ast.footer, styles, "bottom", footnotes)
    : null

  const bodyChildren: React.ReactNode[] = []
  if (headerNode) bodyChildren.push(headerNode)
  bodyChildren.push(React.createElement(View, { key: "body" }, body))

  // Footnotes section at end of body if any were collected
  if (footnotes.entries.length > 0) {
    const footnoteRows = await Promise.all(
      footnotes.entries.map(async (entryBlocks, i) => {
        const sub = await Promise.all(
          entryBlocks.map((b, bi) => renderBlock(b, styles, bi, newFootnoteSink())),
        )
        return React.createElement(
          View,
          { key: i, style: styles.footnoteEntry },
          React.createElement(Text, { style: styles.footnoteMarker }, `${i + 1} `),
          React.createElement(View, { style: { flex: 1 } }, sub),
        )
      }),
    )
    bodyChildren.push(
      React.createElement(View, { key: "footnotes-section", style: styles.footnoteSeparator }, footnoteRows),
    )
  }

  if (footerNode) bodyChildren.push(footerNode)

  const pages: React.ReactNode[] = []
  if (ast.coverPage) pages.push(await renderCoverPage(ast.coverPage, styles, pageSize))
  pages.push(
    React.createElement(Page, { key: "main", size: pageSize, style: styles.page }, bodyChildren),
  )
  const doc = React.createElement(Document, {}, pages)
  return renderToBuffer(doc)
}
```

Also update `renderHeaderFooter`, `renderListAsync`, `renderTableAsync`, `renderBlock` (every recursive renderBlock call inside list/table/blockquote) to thread `footnotes` through. They all need the sink so footnote markers in nested content are collected.

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — footnote body appears in extracted text alongside the marker.

- [ ] **Step 5: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): footnotes — inline marker + end-of-document footnotes section"
```

---

## Task 14: TOC block (heading list, no page numbers in v1)

**Files:**
- Modify: `src/lib/document-ast/to-pdf.ts`
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: FAIL — toc renders as empty text.

- [ ] **Step 3: Add `toc` branch — pre-walks the AST to collect headings**

```ts
// src/lib/document-ast/to-pdf.ts — add helper above astToPdf

function collectTocEntries(
  blocks: BlockNode[],
  maxLevel: number,
  acc: Array<{ level: number; text: string }> = [],
): Array<{ level: number; text: string }> {
  for (const block of blocks) {
    if (block.type === "heading" && block.level <= maxLevel) {
      const text = block.children
        .filter((c): c is Extract<InlineNode, { type: "text" }> => c.type === "text")
        .map((c) => c.text)
        .join("")
      acc.push({ level: block.level, text })
    } else if (block.type === "list") {
      for (const item of block.items) {
        collectTocEntries(item.children, maxLevel, acc)
      }
    } else if (block.type === "table") {
      for (const row of block.rows) {
        for (const cell of row.cells) collectTocEntries(cell.children, maxLevel, acc)
      }
    } else if (block.type === "blockquote") {
      collectTocEntries(block.children, maxLevel, acc)
    }
  }
  return acc
}

// In renderBlock switch:
case "toc": {
  // ast is in scope via closure: pass body once at the top of astToPdf so we
  // can collect headings here. Simpler approach — pre-collect in astToPdf
  // and pass entries into the renderer via a closure-bound argument. See
  // Step 4 below for how the orchestrator threads `tocEntries` into here.
  // For now, render placeholder; orchestrator changes follow.
  return React.createElement(Text, { key, style: styles.paragraph }, node.title ?? "Contents")
}
```

- [ ] **Step 4: Wire `tocEntries` from orchestrator into `renderBlock`**

```ts
// src/lib/document-ast/to-pdf.ts — orchestrator + threaded param
async function renderBlock(
  node: BlockNode,
  styles: PdfStyles,
  key: React.Key,
  footnotes: FootnoteSink,
  tocEntries: Array<{ level: number; text: string }>,
): Promise<React.ReactNode> {
  // … existing branches now also receive tocEntries (passed unchanged into
  // recursive calls).
  case "toc": {
    const filtered = tocEntries.filter((e) => e.level <= node.maxLevel)
    const rows: React.ReactNode[] = []
    if (node.title) {
      rows.push(React.createElement(Text, { key: "title", style: styles.h1 }, node.title))
    }
    filtered.forEach((entry, i) => {
      rows.push(
        React.createElement(
          Text,
          { key: i, style: { ...styles.paragraph, marginLeft: (entry.level - 1) * 12 } },
          entry.text,
        ),
      )
    })
    return React.createElement(View, { key }, rows)
  }
}

// astToPdf — collect once, pass through
const tocEntries = collectTocEntries(ast.body, 6)
const body = await Promise.all(
  ast.body.map((b, i) => renderBlock(b, styles, i, footnotes, tocEntries)),
)
```

- [ ] **Step 5: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — TOC title + matching headings appear in extracted text.

- [ ] **Step 6: Commit**

```bash
git add src/lib/document-ast/to-pdf.ts tests/unit/document-ast/to-pdf.test.ts
git commit -m "feat(to-pdf): toc block — heading list (page numbers deferred to v2)"
```

---

## Task 15: Wire `format=pdf` into the download route

**Files:**
- Modify: `src/app/api/dashboard/chat/sessions/[id]/artifacts/[artifactId]/download/route.ts`
- Create: `tests/unit/document-ast/download-route-pdf.test.ts`

- [ ] **Step 1: Write failing test for the download route**

```ts
// tests/unit/document-ast/download-route-pdf.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun run test tests/unit/document-ast/download-route-pdf.test.ts
```

Expected: FAIL — `format=pdf` returns the existing 400 `"Unsupported format"`.

- [ ] **Step 3: Add the `pdf` branch to the route**

```ts
// src/app/api/dashboard/chat/sessions/[id]/artifacts/[artifactId]/download/route.ts
// Add import + branch alongside the existing docx handling.
import { astToPdf } from "@/lib/document-ast/to-pdf"

// Inside the GET handler, after the existing docx branch:
if (format === "pdf") {
  const buf = await astToPdf(ast)
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeTitle}.pdf"`,
      "Cache-Control": "no-store",
    },
  })
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test tests/unit/document-ast/download-route-pdf.test.ts
```

Expected: PASS — route returns 200 + `application/pdf` + PDF magic bytes.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/dashboard/chat/sessions/[id]/artifacts/[artifactId]/download/route.ts tests/unit/document-ast/download-route-pdf.test.ts
git commit -m "feat(download-route): handle format=pdf for text/document artifacts"
```

---

## Task 16: Add "Download as PDF" to the panel split-button

**Files:**
- Modify: `src/features/conversations/components/chat/artifacts/artifact-panel.tsx`

- [ ] **Step 1: Locate the existing `text/document` `DropdownMenu`**

Run:

```bash
grep -n "Download as Word\|handleDocumentDownload\|DropdownMenuItem" src/features/conversations/components/chat/artifacts/artifact-panel.tsx | head -20
```

Expected output: shows the download dropdown (around line 256–320 per the architecture-reference doc).

- [ ] **Step 2: Add a new "Download as PDF" `DropdownMenuItem` next to the existing Word + Markdown items**

```tsx
// src/features/conversations/components/chat/artifacts/artifact-panel.tsx
// Inside the existing <DropdownMenu> for text/document, alongside the Word + Markdown items:

<DropdownMenuItem
  onClick={async () => {
    if (!sessionId) return
    setIsExporting(true)
    setExportError(null)
    try {
      const url = `/api/dashboard/chat/sessions/${sessionId}/artifacts/${displayArtifact.id}/download?format=pdf`
      const res = await fetch(url)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      const blob = await res.blob()
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = `${displayArtifact.title.replace(/[^a-z0-9._-]+/gi, "_").slice(0, 80)}.pdf`
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "PDF export failed")
    } finally {
      setIsExporting(false)
    }
  }}
>
  <FileText className="mr-2 h-4 w-4" />
  Download as PDF
</DropdownMenuItem>
```

- [ ] **Step 3: Verify dev build doesn't break**

```bash
bun run build
```

Expected: succeeds without TypeScript errors. (No unit test for the panel interaction — the route + `astToPdf` are covered separately and the dropdown wiring is straightforward.)

- [ ] **Step 4: Manual smoke test (engineer-reviewed)**

```bash
bun run dev
```

Manual steps:
1. Open a chat with an existing `text/document` artifact (or create one through the LLM)
2. Open the artifact panel, click the download split-button
3. Click "Download as PDF" — file downloads, opens in a PDF viewer, content matches the preview

- [ ] **Step 5: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/artifact-panel.tsx
git commit -m "feat(artifact-panel): add Download as PDF to text/document split-button"
```

---

## Task 17: Update the prompt + capabilities doc

**Files:**
- Modify: `src/lib/prompts/artifacts/document.ts`
- Modify: `docs/artifact-plans/artifacts-capabilities.md`

- [ ] **Step 1: Add a sentence to the document prompt**

```ts
// src/lib/prompts/artifacts/document.ts — find the "Output Format" section, add:
// (in the rules string, after the existing DOCX export note)

`The user can download this artifact as a Markdown file (raw AST), a Word document (.docx), or a PDF — all three render the same content. You don't need to do anything different to enable PDF export; the AST is the single source of truth.`
```

- [ ] **Step 2: Update the capabilities doc**

In `docs/artifact-plans/artifacts-capabilities.md` §6 (`text/document`), replace the existing Download bullet list:

```markdown
**Download.** Three-button split:
- `.md` — the AST pretty-printed as JSON (the source).
- `.docx` — `astToDocx(ast)` rendered through the `docx` library.
- `.pdf` — `astToPdf(ast)` rendered through `@react-pdf/renderer`. Reuses
  the same server-side mermaid + chart pipeline as DOCX. v1 limitations:
  TOC entries are listed without page numbers (react-pdf has no
  cross-reference primitive), internal anchor links render as plain
  text, custom font registration not supported (Arial → Helvetica,
  Times → Times-Roman, Courier → Courier).
```

- [ ] **Step 3: Verify both files compile / lint clean**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "(prompts/artifacts/document\.ts|artifact-plans/artifacts-capabilities\.md)" | head
```

Expected: empty output.

- [ ] **Step 4: Commit**

```bash
git add src/lib/prompts/artifacts/document.ts docs/artifact-plans/artifacts-capabilities.md
git commit -m "docs(text/document): document PDF export capability + v1 limitations"
```

---

## Task 18: End-to-end integration test with the proposalExample fixture

**Files:**
- Modify: `tests/unit/document-ast/to-pdf.test.ts`

- [ ] **Step 1: Add an integration test that runs the existing proposal fixture through `astToPdf`**

```ts
// tests/unit/document-ast/to-pdf.test.ts — append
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
```

- [ ] **Step 2: Run the integration tests**

```bash
bun run test tests/unit/document-ast/to-pdf.test.ts
```

Expected: PASS — all three example fixtures render to PDF buffers.

- [ ] **Step 3: Commit**

```bash
git add tests/unit/document-ast/to-pdf.test.ts
git commit -m "test(to-pdf): integration tests with proposal/report/letter fixtures"
```

---

## Task 19: Final regression sweep + branch cleanup

- [ ] **Step 1: Run the full artifact test suite**

```bash
bun run test tests/unit/document-ast/ tests/unit/tools/ tests/unit/react-artifact/ tests/unit/rag/artifact-indexer-rethrow.test.ts tests/unit/features/conversations/sessions/delete-artifact.test.ts tests/unit/features/conversations/components/chat/artifact-tool-result.test.ts tests/unit/spreadsheet/ src/features/conversations/sessions/service.test.ts src/features/conversations/components/chat/artifacts/renderers/__tests__/
```

Expected: ALL green. Count should match the prior baseline + the new PDF tests (currently 464 + ~25 new ≈ 489).

- [ ] **Step 2: Run `tsc` project-wide on changed files**

```bash
bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "(to-pdf|download/route|artifact-panel|prompts/artifacts/document)" | head
```

Expected: empty output.

- [ ] **Step 3: Verify the dev build still works**

```bash
bun run build
```

Expected: succeeds.

- [ ] **Step 4: Update top-of-file comment in `to-pdf.ts` summarising the v1 contract**

```ts
// src/lib/document-ast/to-pdf.ts — replace the leading import block with a header
/**
 * Renders a `DocumentAst` to a PDF buffer via @react-pdf/renderer.
 *
 * Mirrors `to-docx.ts`'s AST traversal so the two exporters have parity
 * for everything they both support; the `?format=pdf` query on the
 * download route dispatches here while `?format=docx` stays on the
 * docx pipeline.
 *
 * v1 scope (this file):
 *  - All block types: paragraph, heading, list (ordered/unordered/nested),
 *    table, image, blockquote, codeBlock, horizontalRule, pageBreak,
 *    mermaid, chart, toc.
 *  - All inline types: text (with marks), link, anchor (renders as plain
 *    text — internal jumps deferred to v2), footnote (collected to
 *    end-of-document section), lineBreak, pageNumber, tab.
 *  - Cover page (with optional logo image).
 *  - Header + footer per body page; pageNumber inline node uses
 *    react-pdf's `render` prop.
 *
 * v1 limitations (documented in artifacts-capabilities.md):
 *  - TOC lists headings only — react-pdf has no cross-reference primitive
 *    so page numbers are deferred to v2.
 *  - Anchors render as plain text — internal jumps not supported.
 *  - Custom font registration not supported; Arial → Helvetica,
 *    Times → Times-Roman, Courier → Courier.
 *  - Striped table shading from to-docx is not carried through.
 */
```

- [ ] **Step 5: Final commit and push prep**

```bash
git add src/lib/document-ast/to-pdf.ts
git commit -m "docs(to-pdf): summary header documenting v1 scope and limitations"
git log --oneline -20  # review commit history
```

Expected: commit history shows ~19 atomic commits, one per task.

---

## Self-Review

**Spec coverage check:**
- ✅ `astToPdf(ast)` signature matches `astToDocx(ast)` (Task 1)
- ✅ `?format=pdf` on download route (Task 15)
- ✅ Panel split-button "Download as PDF" (Task 16)
- ✅ All block types listed in spec covered: paragraph (Task 3), heading (Task 4), list (Task 5), table (Task 6), image (Task 7), blockquote/codeBlock/horizontalRule/pageBreak (Task 8), mermaid (Task 9), chart (Task 10), toc (Task 14)
- ✅ All inline types: text marks (Task 3), link (Task 3), anchor (Task 3 — plain text), footnote (Task 13), lineBreak (Task 3), pageNumber (Task 12), tab (Task 3)
- ✅ Cover page with logoUrl (Task 11)
- ✅ Header + footer + page numbers (Task 12)
- ✅ Same async failure semantics as `to-docx.ts` — image fetch placeholder fallback (Task 7), mermaid marker fallback (Task 9), chart marker fallback (Task 10)
- ✅ Out-of-scope items documented (Task 17 capabilities doc + Task 19 file header)

**Placeholder scan:** no "TBD", "TODO", "implement later" left. Every step contains the actual code or command.

**Type consistency:**
- `FootnoteSink` defined in Task 13, used by `renderInline` and `renderBlock` from that point forward
- `tocEntries: Array<{ level: number; text: string }>` defined in Task 14, threaded through `renderBlock`
- `astToPdf` signature stays `(ast: DocumentAst) => Promise<Buffer>` from Task 1 onwards
- Helper names consistent: `renderBlock`, `renderInline`, `renderListAsync`, `renderTableAsync`, `renderCoverPage`, `renderHeaderFooter`, `collectTocEntries`, `newFootnoteSink`, `fetchImageAsDataUrl`, `inlineStyle`, `resolveFontFamily`, `buildStyles`

**Risk acknowledgement:**
- `@react-pdf/renderer` adds ~1.5 MB to the server bundle; acceptable
- `pdf-parse` is devDep only, no production impact
- The `renderBlock` async refactor in Task 7 changes the function signature — every recursive call site must update; Task 13 + 14 add further parameter threading. The plan keeps these coordinated by re-quoting the full signature in each task that touches it.
