"use client"
import { useState } from "react"
import { CodeCellEditor } from "./code-cell-editor"
import { StreamdownContent } from "../../../streamdown-content"

interface Props { source: string; onChange: (next: string) => void }

export function MarkdownCell({ source, onChange }: Props) {
  const [editing, setEditing] = useState(source.trim() === "")

  if (editing) {
    return (
      <div className="border rounded-md bg-background" onBlur={() => setEditing(false)}>
        <CodeCellEditor
          value={source}
          onChange={onChange}
          onRun={() => setEditing(false)}
          autoFocus
        />
      </div>
    )
  }
  return (
    <div
      className="px-4 py-3 prose prose-sm dark:prose-invert max-w-none cursor-text"
      onDoubleClick={() => setEditing(true)}
    >
      <StreamdownContent content={source || "*Double-click to edit markdown*"} />
    </div>
  )
}
