import {
  SPREADSHEET_SPEC_VERSION,
  SPREADSHEET_CAPS,
  type SpreadsheetSpec,
  type ContentShape,
  type ParseResult,
  type SheetSpec,
  type CellSpec,
} from "./types"

export function detectShape(content: string): ContentShape {
  const trimmed = content.trimStart()
  if (trimmed.startsWith("[")) return "array"
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed)
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        parsed.kind === SPREADSHEET_SPEC_VERSION
      ) {
        return "spec"
      }
    } catch {
      // fall through
    }
  }
  return "csv"
}
