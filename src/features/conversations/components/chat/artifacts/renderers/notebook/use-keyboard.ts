"use client"
import { useEffect, useRef } from "react"

interface CommandActions {
  insertAbove: () => void
  insertBelow: () => void
  deleteCell: () => void
  toggleType: (next: "code" | "markdown") => void
  runAndAdvance: () => void
}

export function useNotebookKeyboard(active: boolean, actions: CommandActions) {
  const actionsRef = useRef(actions)
  useEffect(() => { actionsRef.current = actions }, [actions])

  useEffect(() => {
    if (!active) return
    let lastKey = ""
    let lastTime = 0
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inEditor = !!target?.closest(".cm-editor")
      if (inEditor) {
        if (e.key === "Enter" && e.shiftKey) {
          e.preventDefault()
          actionsRef.current.runAndAdvance()
        }
        return
      }
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable) return
      switch (e.key) {
        case "a": actionsRef.current.insertAbove(); break
        case "b": actionsRef.current.insertBelow(); break
        case "m": actionsRef.current.toggleType("markdown"); break
        case "y": actionsRef.current.toggleType("code"); break
        case "d":
          if (lastKey === "d" && Date.now() - lastTime < 500) actionsRef.current.deleteCell()
          lastKey = "d"; lastTime = Date.now()
          break
      }
    }
    document.addEventListener("keydown", handler)
    return () => document.removeEventListener("keydown", handler)
  }, [active])
}
