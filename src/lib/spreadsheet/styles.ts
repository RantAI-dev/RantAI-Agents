import { DEFAULT_THEME, type CellStyleName, type SpreadsheetTheme } from "./types"

export interface ResolvedCellStyle {
  fontColor?: string
  fontBold?: boolean
  fontItalic?: boolean
  fillColor?: string
  /** Tailwind utility classes matching the above, for the HTML preview. */
  classNames: string
}

export function resolveCellStyle(
  style: CellStyleName | undefined,
  theme?: SpreadsheetTheme
): ResolvedCellStyle {
  const t = { ...DEFAULT_THEME, ...(theme ?? {}) }
  switch (style) {
    case "header":
      return {
        fontBold: true,
        classNames: "font-semibold text-foreground",
      }
    case "input":
      return {
        fontColor: t.inputColor,
        classNames: "text-blue-600 dark:text-blue-400",
      }
    case "formula":
      return {
        fontColor: t.formulaColor,
        classNames: "text-foreground",
      }
    case "cross-sheet":
      return {
        fontColor: t.crossSheetColor,
        classNames: "text-emerald-600 dark:text-emerald-400",
      }
    case "highlight":
      return {
        fillColor: t.highlightFill,
        classNames: "bg-yellow-200/60 dark:bg-yellow-900/40",
      }
    case "note":
      return {
        fontItalic: true,
        fontColor: "#666666",
        classNames: "italic text-muted-foreground",
      }
    default:
      return { classNames: "" }
  }
}
