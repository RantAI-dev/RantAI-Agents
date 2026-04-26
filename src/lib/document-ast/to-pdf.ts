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
