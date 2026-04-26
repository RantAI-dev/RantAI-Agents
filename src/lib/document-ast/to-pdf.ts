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
