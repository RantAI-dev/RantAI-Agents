"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"

/** Copy text with a "copied" state that resets, and a fallback for old browsers. */
export function useCopy() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = useCallback(async (text: string) => {
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      const ta = document.createElement("textarea")
      ta.value = text
      ta.setAttribute("readonly", "")
      ta.style.position = "fixed"
      ta.style.opacity = "0"
      document.body.appendChild(ta)
      ta.select()
      try {
        ok = document.execCommand("copy")
      } catch {
        ok = false
      }
      ta.remove()
    }
    setState(ok ? "copied" : "failed")
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState("idle"), 2000)
  }, [])
  return { state, copy }
}

const DESKTOP_MOTION =
  "(min-width: 768px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)"

/**
 * rantai-page `hooks/use-desktop-motion.ts`: enhanced scrolling (the footer's
 * overscroll reveal) is for mouse/trackpad desktops; touch keeps native inertia.
 */
export function useDesktopMotion() {
  return useSyncExternalStore(
    (onStoreChange) => {
      const media = window.matchMedia(DESKTOP_MOTION)
      media.addEventListener("change", onStoreChange)
      return () => media.removeEventListener("change", onStoreChange)
    },
    () => window.matchMedia(DESKTOP_MOTION).matches,
    () => false
  )
}
