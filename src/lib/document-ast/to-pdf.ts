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
import "server-only"
import { Document, Page, Text, View, Link, Image, renderToBuffer } from "@react-pdf/renderer"
import type { Style } from "@react-pdf/types"
import React from "react"
import type { DocumentAst, BlockNode, InlineNode } from "./schema"
import { buildStyles, type PdfStyles } from "./to-pdf-styles"
import { mermaidToSvg } from "@/lib/rendering/server/mermaid-to-svg"
import { svgToPng } from "@/lib/rendering/server/svg-to-png"
import { resizeSvg } from "@/lib/rendering/resize-svg"
import { chartToSvg } from "@/lib/rendering/chart-to-svg"

const HEADING_STYLE_KEYS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const
const BULLET_CHARS = ["•", "◦", "▪"] as const

const PLACEHOLDER_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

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

async function fetchImageAsDataUrl(src: string): Promise<string> {
  if (src.startsWith("data:")) return src
  try {
    const res = await fetch(src, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const contentType = res.headers.get("content-type") ?? "image/png"
    return `data:${contentType};base64,${buf.toString("base64")}`
  } catch (err) {
    console.warn("[to-pdf] image fetch failed, substituting placeholder:", err)
    return `data:image/png;base64,${PLACEHOLDER_PNG_BASE64}`
  }
}

function inlineStyle(node: Extract<InlineNode, { type: "text" }>, styles: PdfStyles): Style {
  const style: Record<string, unknown> = {}
  if (node.bold) Object.assign(style, styles.bold)
  if (node.italic) Object.assign(style, styles.italic)
  if (node.underline) Object.assign(style, styles.underline)
  if (node.strike) Object.assign(style, styles.strike)
  if (node.code) Object.assign(style, styles.code)
  if (node.superscript) Object.assign(style, styles.superscript)
  if (node.subscript) Object.assign(style, styles.subscript)
  if (node.color) style.color = node.color
  return style as Style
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
      // v1: anchors render as plain text — internal jumps not supported.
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

async function renderListAsync(
  node: Extract<BlockNode, { type: "list" }>,
  styles: PdfStyles,
  level: number,
  key: React.Key,
  footnotes: FootnoteSink,
  tocEntries: Array<{ level: number; text: string }>,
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
          ? firstParagraph.children.map((c, j) => renderInline(c, styles, j, footnotes))
          : "",
      ),
    )
    const sub = item.subList
      ? await renderListAsync(
          { type: "list", ordered: item.subList.ordered, items: item.subList.items },
          styles,
          level + 1,
          `${i}-sub`,
          footnotes,
          tocEntries,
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
  footnotes: FootnoteSink,
  tocEntries: Array<{ level: number; text: string }>,
): Promise<React.ReactNode> {
  // columnWidths come in dxa (twentieths of a point); react-pdf uses absolute
  // px-equivalent units, but the ratio is what matters for laying out cells
  // proportionally. Sum to compute percentage widths.
  const totalDxa = node.columnWidths.reduce((acc, w) => acc + w, 0)
  const colPercents = node.columnWidths.map((w) =>
    totalDxa > 0 ? (w / totalDxa) * 100 : 100 / node.columnWidths.length,
  )
  const rows = await Promise.all(node.rows.map(async (row, ri) => {
    const cells = await Promise.all(row.cells.map(async (cell, ci) => {
      const widthPct = colPercents[ci] ?? 100 / node.columnWidths.length
      const cellChildren = await Promise.all(cell.children.map((b, bi) => renderBlock(b, styles, bi, footnotes, tocEntries)))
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

async function renderBlock(
  node: BlockNode,
  styles: PdfStyles,
  key: React.Key,
  footnotes: FootnoteSink,
  tocEntries: Array<{ level: number; text: string }>,
): Promise<React.ReactNode> {
  switch (node.type) {
    case "paragraph":
      return React.createElement(
        Text,
        { key, style: styles.paragraph },
        node.children.map((c, i) => renderInline(c, styles, i, footnotes)),
      )
    case "heading": {
      const styleKey = HEADING_STYLE_KEYS[node.level - 1] ?? HEADING_STYLE_KEYS[5]
      return React.createElement(
        Text,
        { key, style: styles[styleKey] },
        node.children.map((c, i) => renderInline(c, styles, i, footnotes)),
      )
    }
    case "list":
      return renderListAsync(node, styles, 0, key, footnotes, tocEntries)
    case "table":
      return renderTableAsync(node, styles, key, footnotes, tocEntries)
    case "image": {
      const dataUrl = await fetchImageAsDataUrl(node.src)
      const children: React.ReactNode[] = [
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
    case "blockquote": {
      const childResults = await Promise.all(
        node.children.map((b, bi) => renderBlock(b, styles, bi, footnotes, tocEntries)),
      )
      const out: React.ReactNode[] = [...childResults]
      if (node.attribution) {
        out.push(
          React.createElement(
            Text,
            {
              key: "attr",
              style: { ...styles.paragraph, ...styles.italic, textAlign: "right" },
            },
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
          React.createElement(Text, { key: i }, line.length > 0 ? line : " "),
        ),
      )
    case "horizontalRule":
      return React.createElement(View, { key, style: styles.horizontalRule })
    case "pageBreak":
      // react-pdf emits a page break via an empty View with break={true}.
      return React.createElement(View, { key, break: true })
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
          { key, style: { ...styles.paragraph, ...styles.italic, color: "#6B7280" } },
          `[diagram failed to render${node.caption ? `: ${node.caption}` : ""}]`,
        )
      }
    }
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
          { key, style: { ...styles.paragraph, ...styles.italic, color: "#6B7280" } },
          `[chart failed to render${node.caption ? `: ${node.caption}` : ""}]`,
        )
      }
    }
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
    default:
      // Other block types arrive in later tasks. Render an empty Text so
      // unknown blocks don't crash the layout during incremental rollout.
      return React.createElement(Text, { key }, "")
  }
}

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

async function renderHeaderFooter(
  section: NonNullable<DocumentAst["header"] | DocumentAst["footer"]>,
  styles: PdfStyles,
  position: "top" | "bottom",
  footnotes: FootnoteSink,
  tocEntries: Array<{ level: number; text: string }>,
): Promise<React.ReactNode> {
  const children = await Promise.all(section.children.map((b, i) => renderBlock(b, styles, i, footnotes, tocEntries)))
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

export async function astToPdf(ast: DocumentAst): Promise<Buffer> {
  const styles = buildStyles(ast.meta.font, ast.meta.fontSize ?? 12)
  const pageSize = ast.meta.pageSize === "a4" ? "A4" : "LETTER"
  const footnotes = newFootnoteSink()
  const tocEntries = collectTocEntries(ast.body, 6)
  const body = await Promise.all(ast.body.map((b, i) => renderBlock(b, styles, i, footnotes, tocEntries)))
  const headerNode = ast.header ? await renderHeaderFooter(ast.header, styles, "top", footnotes, tocEntries) : null
  const footerNode = ast.footer ? await renderHeaderFooter(ast.footer, styles, "bottom", footnotes, tocEntries) : null
  const bodyChildren: React.ReactNode[] = []
  if (headerNode) bodyChildren.push(headerNode)
  bodyChildren.push(React.createElement(View, { key: "body" }, body))

  // Footnotes section at end of body if any were collected.
  // Each entry uses a fresh sink so nested footnotes inside the entry don't recurse.
  if (footnotes.entries.length > 0) {
    const footnoteRows = await Promise.all(
      footnotes.entries.map(async (entryBlocks, i) => {
        const sub = await Promise.all(
          entryBlocks.map((b, bi) => renderBlock(b, styles, bi, newFootnoteSink(), tocEntries)),
        )
        return React.createElement(
          View,
          { key: i, style: styles.footnoteEntry },
          React.createElement(Text, { key: "marker", style: styles.footnoteMarker }, `${i + 1} `),
          React.createElement(View, { key: "body", style: { flex: 1 } }, sub),
        )
      }),
    )
    bodyChildren.push(
      React.createElement(View, { key: "footnotes-section", style: styles.footnoteSeparator }, footnoteRows),
    )
  }

  if (footerNode) bodyChildren.push(footerNode)
  const pages: React.ReactNode[] = []
  if (ast.coverPage) {
    pages.push(await renderCoverPage(ast.coverPage, styles, pageSize))
  }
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
