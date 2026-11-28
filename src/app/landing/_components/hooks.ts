"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"

const subscribeMotion = (cb: () => void) => {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
  mq.addEventListener("change", cb)
  return () => mq.removeEventListener("change", cb)
}

/** True when the visitor asked for less motion. False on the server. */
export function useReducedMotion() {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false
  )
}

/**
 * Marks an element `data-seen="false"` until it scrolls into view, then
 * "true". Without JavaScript the attribute is never set, so nothing hides.
 * Returns whether it has been seen and whether it is on screen now.
 */
export function useSeen<T extends HTMLElement>(margin = "-12% 0px") {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  const [onScreen, setOnScreen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.getBoundingClientRect().top > window.innerHeight * 0.9) el.dataset.seen = "false"
    const io = new IntersectionObserver(
      ([e]) => {
        setOnScreen(e.isIntersecting)
        if (e.isIntersecting) {
          el.dataset.seen = "true"
          setSeen(true)
        }
      },
      { rootMargin: margin }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [margin])
  return { ref, seen, onScreen }
}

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

/** Matches a media query on the client; `fallback` on the server and first paint. */
export function useMedia(query: string, fallback = false) {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query)
      mq.addEventListener("change", cb)
      return () => mq.removeEventListener("change", cb)
    },
    () => window.matchMedia(query).matches,
    () => fallback
  )
}
