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

/** react-pdf's three built-in font families don't share a uniform suffix
 *  pattern: Times uses `-Bold`/`-Italic`/`-BoldItalic` (not `-Roman-Bold`),
 *  while Helvetica/Courier use `-Bold`/`-Oblique`/`-BoldOblique`. Resolve
 *  each variant explicitly so we never emit a name react-pdf can't load. */
function resolveVariants(family: string) {
  if (family === "Times-Roman") {
    return { regular: "Times-Roman", bold: "Times-Bold", italic: "Times-Italic", boldItalic: "Times-BoldItalic" }
  }
  // Helvetica + Courier share the same suffix scheme
  return { regular: family, bold: `${family}-Bold`, italic: `${family}-Oblique`, boldItalic: `${family}-BoldOblique` }
}

export const HEADING_SIZES_PT = [20, 16, 14, 12, 12, 12] as const

export function buildStyles(font: string | undefined, fontSizePt: number) {
  const family = resolveFontFamily(font)
  const v = resolveVariants(family)
  return StyleSheet.create({
    page: {
      padding: 72,
      fontFamily: v.regular,
      fontSize: fontSizePt,
    },
    paragraph: { marginBottom: 8, lineHeight: 1.4 },
    bold: { fontFamily: v.bold },
    italic: { fontFamily: v.italic },
    underline: { textDecoration: "underline" },
    strike: { textDecoration: "line-through" },
    code: { fontFamily: "Courier", fontSize: fontSizePt - 1, backgroundColor: "#F3F4F6" },
    superscript: { fontSize: fontSizePt * 0.7, verticalAlign: "super" as const },
    subscript: { fontSize: fontSizePt * 0.7, verticalAlign: "sub" as const },
    h1: { fontSize: 20, fontFamily: v.bold, marginBottom: 8, marginTop: 12 },
    h2: { fontSize: 16, fontFamily: v.bold, marginBottom: 6, marginTop: 10 },
    h3: { fontSize: 14, fontFamily: v.bold, marginBottom: 4, marginTop: 8 },
    h4: { fontSize: 12, fontFamily: v.bold, marginBottom: 4, marginTop: 6 },
    h5: { fontSize: 12, fontFamily: v.bold, marginBottom: 4, marginTop: 6 },
    h6: { fontSize: 12, fontFamily: v.bold, marginBottom: 4, marginTop: 6 },
    listItem: { marginLeft: 18, marginBottom: 4, flexDirection: "row" },
    listBullet: { width: 14 },
    table: { width: "100%", borderTop: "1px solid #D0D7DE", borderLeft: "1px solid #D0D7DE" },
    tableRow: { flexDirection: "row" },
    tableCell: {
      borderBottom: "1px solid #D0D7DE",
      borderRight: "1px solid #D0D7DE",
      padding: 4,
    },
    blockquote: { borderLeft: "3px solid #808080", paddingLeft: 12, marginVertical: 6, fontFamily: v.italic },
    codeBlock: { fontFamily: "Courier", fontSize: 10, backgroundColor: "#F3F4F6", padding: 6, marginVertical: 6 },
    horizontalRule: { borderTop: "1px solid #808080", marginVertical: 8 },
    image: { marginVertical: 8 },
    caption: { fontSize: 10, fontFamily: v.italic, color: "#6B7280", textAlign: "center", marginTop: 4 },
    coverPage: { padding: 144, alignItems: "center", justifyContent: "center" },
    coverTitle: { fontSize: 28, fontFamily: v.bold, marginBottom: 12, textAlign: "center" },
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
