"use client"

import { useState, useMemo, useCallback } from "react"
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  flexRender,
  type SortingState,
  type ColumnDef,
} from "@tanstack/react-table"
import { ArrowUpDown, Download, Search, AlertTriangle } from "@/lib/icons"

interface SheetRendererProps {
  content: string
  /** Optional artifact title — used to derive a download filename. */
  title?: string
}

type RowData = Record<string, string>

export function SheetRenderer({ content, title }: SheetRendererProps) {
  const [sorting, setSorting] = useState<SortingState>([])
  const [globalFilter, setGlobalFilter] = useState("")

  const { headers, rows, parseError } = useMemo(() => {
    try {
      const trimmed = content.trimStart()
      // Temporary Phase 1 guard: JSON spec renders as pretty-printed JSON
      // until Phase 2 ships SpecWorkbookView. Prevents the CSV parser from
      // choking on "{...}" content.
      if (trimmed.startsWith("{")) {
        try {
          const maybeSpec = JSON.parse(trimmed)
          if (maybeSpec?.kind === "spreadsheet/v1") {
            return {
              headers: ["JSON Spec (Phase 1 placeholder)"],
              rows: [{ "JSON Spec (Phase 1 placeholder)": JSON.stringify(maybeSpec, null, 2) }],
              parseError: null,
            }
          }
        } catch {
          // fall through to existing behavior
        }
      }
      // Try JSON array first
      if (trimmed.startsWith("[")) {
        const data = JSON.parse(content)
        if (Array.isArray(data) && data.length > 0) {
          const headers = Object.keys(data[0])
          const rows: RowData[] = data.map((item: Record<string, unknown>) => {
            const row: RowData = {}
            headers.forEach((h) => {
              row[h] = String(item[h] ?? "")
            })
            return row
          })
          return { headers, rows, parseError: null }
        }
      }
      // Fall back to CSV parsing
      const lines = parseCSV(content)
      if (lines.length < 2)
        return { headers: [], rows: [], parseError: "No data rows found" }
      const headers = lines[0]
      const rows: RowData[] = lines.slice(1).map((row) => {
        const obj: RowData = {}
        headers.forEach((h, i) => {
          obj[h] = row[i] || ""
        })
        return obj
      })
      return { headers, rows, parseError: null }
    } catch (err) {
      return {
        headers: [] as string[],
        rows: [] as RowData[],
        parseError:
          err instanceof Error ? err.message : "Failed to parse data",
      }
    }
  }, [content])

  const columns = useMemo<ColumnDef<RowData>[]>(
    () =>
      headers.map((h) => ({
        accessorKey: h,
        header: h,
      })),
    [headers]
  )

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  })

  // Whether the active filter is hiding any rows. Affects the download
  // button label so users know they're getting the filtered subset.
  const isFiltered =
    table.getRowModel().rows.length !== rows.length

  const handleExportCSV = useCallback(() => {
    const escape = (v: string) =>
      v.includes(",") || v.includes('"') || v.includes("\n")
        ? `"${v.replace(/"/g, '""')}"`
        : v
    const csvRows = [headers.map(escape).join(",")]
    table.getRowModel().rows.forEach((row) => {
      csvRows.push(
        headers
          .map((h) => escape(row.original[h] || ""))
          .join(",")
      )
    })
    // Slugify the artifact title for the filename so multiple downloads from
    // the same session don't collide on `export.csv`. Falls back to "sheet"
    // when the renderer is used without a title.
    const slug = (title ?? "sheet")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "sheet"
    const filename = isFiltered ? `${slug}-filtered.csv` : `${slug}.csv`
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }, [headers, table, title, isFiltered])

  if (parseError) {
    return (
      <div className="p-4">
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2.5 text-amber-500">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="text-sm font-medium">
              Could not parse table data
            </span>
          </div>
          <div className="px-3 py-2 border-t border-amber-500/20 text-xs text-amber-500/80">
            {parseError}
          </div>
          <pre className="px-3 py-3 border-t border-amber-500/20 text-xs text-muted-foreground overflow-auto max-h-64 whitespace-pre-wrap font-mono bg-muted/30">
            {content}
          </pre>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-4 py-2 border-b shrink-0">
        <Search className="h-4 w-4 text-muted-foreground shrink-0" />
        <input
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
          placeholder="Filter..."
          className="flex-1 text-sm bg-transparent outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          onClick={handleExportCSV}
          title={
            isFiltered
              ? "Download only the rows currently matching the filter"
              : "Download all rows as CSV"
          }
          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground hover:text-foreground rounded-md hover:bg-muted transition-colors"
        >
          <Download className="h-3.5 w-3.5" />
          {isFiltered ? "CSV (filtered)" : "CSV"}
        </button>
        <span className="text-xs text-muted-foreground tabular-nums">
          {table.getRowModel().rows.length} rows
        </span>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted/80 backdrop-blur-sm z-10">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => (
                  <th
                    key={header.id}
                    onClick={header.column.getToggleSortingHandler()}
                    className="px-3 py-2 text-left text-xs font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none border-b whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      {flexRender(
                        header.column.columnDef.header,
                        header.getContext()
                      )}
                      <ArrowUpDown className="h-3 w-3 opacity-50" />
                    </div>
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                className="border-b border-border/50 hover:bg-muted/30"
              >
                {row.getVisibleCells().map((cell) => (
                  <td
                    key={cell.id}
                    className="px-3 py-1.5 text-sm whitespace-nowrap"
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * Simple RFC 4180 CSV parser handling quoted fields. Field values are
 * preserved as-is (no `.trim()` on push) so leading/trailing whitespace the
 * author intentionally included survives the round-trip; trimming for
 * display purposes is left to the table cell renderer.
 */
function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let current: string[] = []
  let field = ""
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        field += ch
      }
    } else {
      if (ch === '"') {
        inQuotes = true
      } else if (ch === ",") {
        current.push(field)
        field = ""
      } else if (ch === "\n" || (ch === "\r" && text[i + 1] === "\n")) {
        current.push(field)
        field = ""
        if (current.some((c) => c.trim().length > 0)) rows.push(current)
        current = []
        if (ch === "\r") i++
      } else {
        field += ch
      }
    }
  }
  if (field || current.length) {
    current.push(field)
    if (current.some((c) => c.trim().length > 0)) rows.push(current)
  }
  return rows
}
