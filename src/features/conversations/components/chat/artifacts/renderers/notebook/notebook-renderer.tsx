"use client"
import { useState, useMemo, useCallback } from "react"
import { parseNotebookContent } from "@/lib/notebook/serialize"
import { toIpynb } from "@/lib/notebook/ipynb"
import { toPercent } from "@/lib/notebook/percent"
import { toHtml } from "@/lib/notebook/html-export"
import { makeCodeCell, makeMarkdownCell, type Cell, type NotebookContent } from "@/lib/notebook/types"
import { useKernel, type CellRuntimeState } from "./use-kernel"
import { NotebookCell } from "./cell"
import { NotebookToolbar } from "./notebook-toolbar"

interface Props { content: string; onFixWithAI?: (err: string) => void }

function downloadBlob(filename: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function NotebookRenderer({ content, onFixWithAI }: Props) {
  const initial = useMemo<NotebookContent>(() => {
    try { return parseNotebookContent(content) } catch { return parseNotebookContent("") }
  }, [content])

  const [nb, setNb] = useState<NotebookContent>(initial)
  const [runtime, setRuntime] = useState<Record<string, CellRuntimeState>>({})

  const onCellUpdate = useCallback((cellId: string, state: CellRuntimeState) => {
    setRuntime((prev) => ({ ...prev, [cellId]: state }))
    setNb((prev) => ({
      ...prev,
      cells: prev.cells.map((c) => (c.id === cellId ? { ...c, outputs: state.outputs, executionCount: state.executionCount } : c)),
    }))
  }, [])

  const { kernelStatus, runCell, interrupt, restart } = useKernel(onCellUpdate)

  const updateCell = useCallback((id: string, patch: Partial<Cell>) => {
    setNb((prev) => ({ ...prev, cells: prev.cells.map((c) => (c.id === id ? { ...c, ...patch } : c)) }))
  }, [])

  const insertBelow = useCallback((id: string, type: "code" | "markdown") => {
    setNb((prev) => {
      const idx = prev.cells.findIndex((c) => c.id === id)
      const cell = type === "code" ? makeCodeCell("") : makeMarkdownCell("")
      const cells = [...prev.cells.slice(0, idx + 1), cell, ...prev.cells.slice(idx + 1)]
      return { ...prev, cells }
    })
  }, [])

  const deleteCell = useCallback((id: string) => {
    setNb((prev) => {
      if (prev.cells.length <= 1) return prev
      return { ...prev, cells: prev.cells.filter((c) => c.id !== id) }
    })
  }, [])

  const runAll = useCallback(() => {
    for (const c of nb.cells) {
      if (c.type === "code" && c.source.trim()) runCell(c.id, c.source)
    }
  }, [nb.cells, runCell])

  const onDownload = useCallback((fmt: "ipynb" | "py" | "html") => {
    if (fmt === "ipynb") downloadBlob("notebook.ipynb", "application/json", JSON.stringify(toIpynb(nb), null, 2))
    else if (fmt === "py") downloadBlob("notebook.py", "text/x-python", toPercent(nb))
    else downloadBlob("notebook.html", "text/html", toHtml(nb))
  }, [nb])

  return (
    <div className="flex flex-col h-full">
      <NotebookToolbar kernelStatus={kernelStatus} onRunAll={runAll} onInterrupt={interrupt} onRestart={restart} onDownload={onDownload} />
      <div className="flex-1 overflow-auto px-6 py-4">
        {nb.cells.map((cell) => (
          <NotebookCell
            key={cell.id}
            cell={cell}
            status={runtime[cell.id]?.status ?? "idle"}
            onChangeSource={(src) => updateCell(cell.id, { source: src })}
            onRun={() => runCell(cell.id, cell.source)}
            onDelete={() => deleteCell(cell.id)}
            onInsertBelow={(type) => insertBelow(cell.id, type)}
            onFixWithAI={onFixWithAI}
          />
        ))}
      </div>
    </div>
  )
}
