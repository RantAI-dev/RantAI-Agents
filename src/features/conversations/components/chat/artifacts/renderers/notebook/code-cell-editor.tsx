"use client"

import CodeMirror from "@uiw/react-codemirror"
import { python } from "@codemirror/lang-python"
import { oneDark } from "@codemirror/theme-one-dark"
import { keymap } from "@codemirror/view"
import { useTheme } from "next-themes"
import { useMemo } from "react"

interface Props {
  value: string
  onChange: (next: string) => void
  onRun: () => void
  onRunBelow?: () => void
  readOnly?: boolean
  autoFocus?: boolean
}

export function CodeCellEditor({ value, onChange, onRun, onRunBelow, readOnly, autoFocus }: Props) {
  const { resolvedTheme } = useTheme()
  const extensions = useMemo(() => [
    python(),
    keymap.of([
      { key: "Mod-Enter", run: () => { onRun(); return true } },
      { key: "Shift-Enter", run: () => { (onRunBelow ?? onRun)(); return true } },
    ]),
  ], [onRun, onRunBelow])

  return (
    <CodeMirror
      value={value}
      height="auto"
      minHeight="2rem"
      theme={resolvedTheme === "dark" ? oneDark : "light"}
      extensions={extensions}
      onChange={onChange}
      readOnly={readOnly}
      autoFocus={autoFocus}
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
      }}
      className="text-sm"
    />
  )
}
