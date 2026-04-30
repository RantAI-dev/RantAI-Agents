"use client"
import type { Cell as CellModel } from "@/lib/notebook/types"
import { CodeCellEditor } from "./code-cell-editor"
import { CellOutput } from "./cell-output"
import { MarkdownCell } from "./markdown-cell"
import { Play, Trash2, Plus, GripVertical, Loader2 } from "@/lib/icons"

interface Props {
  cell: CellModel
  status: "idle" | "running" | "done" | "error"
  onChangeSource: (next: string) => void
  onRun: () => void
  onDelete: () => void
  onInsertBelow: (type: "code" | "markdown") => void
  onFixWithAI?: (err: string) => void
}

export function NotebookCell({ cell, status, onChangeSource, onRun, onDelete, onInsertBelow, onFixWithAI }: Props) {
  const counter = cell.executionCount === null ? " " : status === "running" ? "*" : String(cell.executionCount)

  return (
    <div className="group relative border rounded-md bg-background mb-3">
      <div className="absolute -left-7 top-1 hidden group-hover:flex flex-col items-center gap-1">
        <button type="button" className="p-0.5 text-muted-foreground hover:text-foreground" aria-label="Drag">
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={onDelete} className="p-0.5 text-muted-foreground hover:text-destructive" aria-label="Delete">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {cell.type === "code" ? (
        <>
          <div className="flex items-start">
            <div className="w-12 shrink-0 pt-2 text-center text-xs font-mono text-muted-foreground select-none">
              [{counter}]
            </div>
            <div className="flex-1 min-w-0">
              <CodeCellEditor value={cell.source} onChange={onChangeSource} onRun={onRun} />
            </div>
            <div className="shrink-0 pt-1 pr-1">
              <button
                type="button"
                onClick={onRun}
                disabled={status === "running"}
                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50"
                aria-label="Run cell"
                title="Run cell (⌘/Ctrl+Enter)"
              >
                {status === "running" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <CellOutput outputs={cell.outputs} onFixWithAI={onFixWithAI} />
        </>
      ) : (
        <MarkdownCell source={cell.source} onChange={onChangeSource} />
      )}

      <div className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 hidden group-hover:flex gap-1 z-10">
        <button
          type="button"
          onClick={() => onInsertBelow("code")}
          className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted inline-flex items-center gap-0.5"
        >
          <Plus className="h-3 w-3" /> Code
        </button>
        <button
          type="button"
          onClick={() => onInsertBelow("markdown")}
          className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted inline-flex items-center gap-0.5"
        >
          <Plus className="h-3 w-3" /> Markdown
        </button>
      </div>
    </div>
  )
}
