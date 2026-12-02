"use client"

import Lenis from "lenis"
import "lenis/dist/lenis.css"
import { useEffect } from "react"

import { useDesktopMotion } from "./hooks"

/**
 * rantai-page `components/layout/smooth-scroll.tsx`, so Agents scrolls like
 * rantai.dev and Claw: Lenis on mouse and trackpad desktops, native inertia
 * on touch, no smoothing when the visitor asks for less motion. In-page
 * links glide there too (Lenis's anchors on a desktop, `glideTo` on a phone).
 * Mounted by the landing page only; the app keeps native scrolling.
 */

/** Sections already carry `scroll-margin-top` (landing.css); this is the fallback. */
const ANCHOR_OFFSET = 72

let activeLenis: Lenis | null = null
let glide = 0

/**
 * Without Lenis (phones), glides there frame by frame: native smooth
 * scrolling is not reliable everywhere. A touch or wheel stops it.
 */
function glideTo(y: number, duration: number) {
  cancelAnimationFrame(glide)
  const from = window.scrollY
  const max = document.documentElement.scrollHeight - window.innerHeight
  const to = Math.max(0, Math.min(max, y))
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  if (reduce || Math.abs(to - from) < 2) {
    window.scrollTo(0, to)
    return
  }
  const stop = () => {
    cancelAnimationFrame(glide)
    window.removeEventListener("touchstart", stop)
    window.removeEventListener("wheel", stop)
  }
  window.addEventListener("touchstart", stop, { passive: true })
  window.addEventListener("wheel", stop, { passive: true })
  const start = performance.now()
  const ms = duration * 1000
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / ms)
    // A soft ease in and out, so the middle of a long trip doesn't rush
    const k = (1 - Math.cos(Math.PI * t)) / 2
    window.scrollTo(0, from + (to - from) * k)
    if (t < 1) glide = requestAnimationFrame(tick)
    else stop()
  }
  glide = requestAnimationFrame(tick)
}

/** Smoothly scrolls to `y`, through Lenis when it is running. */
export function smoothScrollTo(y: number, duration = 0.9) {
  if (activeLenis) activeLenis.scrollTo(y, { duration })
  else glideTo(y, duration)
}

/** Scrolls to the top, through Lenis when it is running. */
export function scrollToTop() {
  if (activeLenis) activeLenis.scrollTo(0)
  else glideTo(0, 0.9)
}

/** Smoothly scrolls to an in-page section (`#get`), below the bar. */
function scrollToId(id: string) {
  const el = id === "top" ? null : document.getElementById(id)
  if (id !== "top" && !el) return false
  const margin = el ? Number.parseFloat(getComputedStyle(el).scrollMarginTop) : 0
  const y = el ? el.getBoundingClientRect().top + window.scrollY - (margin || ANCHOR_OFFSET) : 0
  smoothScrollTo(y)
  return true
}

export function SmoothScroll() {
  const desktopMotion = useDesktopMotion()

  useEffect(() => {
    if (!desktopMotion) return

    const lenis = new Lenis({
      lerp: 0.1,
      autoRaf: true,
      anchors: true,
    })
    activeLenis = lenis

    return () => {
      lenis.destroy()
      if (activeLenis === lenis) activeLenis = null
    }
  }, [desktopMotion])

  // Phones (no Lenis): in-page links glide instead of jumping.
  useEffect(() => {
    if (desktopMotion) return
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.("a[href^='#']")
      if (!(a instanceof HTMLAnchorElement)) return
      let id = ""
      try {
        id = decodeURIComponent(a.hash.slice(1))
      } catch {
        return
      }
      // The skip link moves focus; it keeps the browser's own jump.
      if (!id || id === "main" || !scrollToId(id)) return
      e.preventDefault()
    }
    document.addEventListener("click", onClick)
    return () => document.removeEventListener("click", onClick)
  }, [desktopMotion])

  return null
}
