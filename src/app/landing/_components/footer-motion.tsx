"use client"

import { useEffect, useRef } from "react"
import { ArrowUp } from "lucide-react"

import { useDesktopMotion } from "./hooks"

/**
 * The family footer's motion (rantai-page `components/layout/footer-motion.tsx`,
 * same as the Claw site's footer-motion.tsx): pieces rise in as the footer scrolls into
 * view, the giant wordmark's letters rise one by one and lift near the
 * cursor, and on a desktop a pull past the end of the page reveals the
 * whole word. Here without the motion library: one observer and CSS
 * transitions (`[data-reveal]`, landing.css), so the footer costs almost no
 * JavaScript; the overscroll reveal is rantai.dev's code as is. Without JavaScript nothing is hidden: only pieces the script arms can hide.
 */

export function FooterReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>("footer [data-reveal]")]
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.setAttribute("data-shown", "")
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: "0px 0px -60px 0px" }
    )
    // Arm only what is still below the screen, so nothing that is already
    // visible blinks, and a page whose script never loads shows everything.
    for (const el of els) {
      if (el.dataset.reveal === "letter") continue
      if (el.getBoundingClientRect().top > window.innerHeight) {
        el.setAttribute("data-armed", "")
        io.observe(el)
      }
    }
    // The wordmark's letters rise together, staggered, once 30 % of the word
    // is in view (rantai.dev: whileInView amount 0.3, staggerChildren 0.06).
    const words = [...document.querySelectorAll<HTMLElement>("footer [data-reveal-word]")]
    const wordIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          e.target.querySelectorAll("[data-reveal=letter]").forEach((l) => l.setAttribute("data-shown", ""))
          wordIo.unobserve(e.target)
        }
      },
      { threshold: 0.3 }
    )
    for (const w of words) {
      if (w.getBoundingClientRect().top > window.innerHeight) {
        w.querySelectorAll("[data-reveal=letter]").forEach((l) => l.setAttribute("data-armed", ""))
        wordIo.observe(w)
      }
    }
    return () => {
      io.disconnect()
      wordIo.disconnect()
    }
  }, [])
  return null
}

export function FooterWordmark({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const desktopMotion = useDesktopMotion()

  // Near the cursor the letters lift and brighten.
  useEffect(() => {
    const root = ref.current
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const waves = [...root.querySelectorAll<HTMLElement>("[data-wave]")]
    const inks = [...root.querySelectorAll<HTMLElement>("[data-wave-ink]")]
    const current = waves.map(() => 0)
    let pointerX: number | null = null
    let frame = 0
    const tick = () => {
      let moving = false
      const reach = root.clientWidth * 0.18
      waves.forEach((el, i) => {
        let goal = 0
        if (pointerX !== null) {
          const r = el.getBoundingClientRect()
          const k = Math.max(0, 1 - Math.abs(pointerX - (r.left + r.width / 2)) / reach)
          goal = k * k * (3 - 2 * k)
        }
        current[i] += (goal - current[i]) * 0.12
        if (Math.abs(goal - current[i]) > 0.002) moving = true
        el.style.transform = `translateY(${-8 * current[i]}%)`
        inks[i].style.opacity = String(current[i])
      })
      frame = moving ? requestAnimationFrame(tick) : 0
    }
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(tick)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return
      pointerX = e.clientX
      kick()
    }
    const leave = () => {
      pointerX = null
      kick()
    }
    root.addEventListener("pointermove", move)
    root.addEventListener("pointerleave", leave)
    return () => {
      cancelAnimationFrame(frame)
      root.removeEventListener("pointermove", move)
      root.removeEventListener("pointerleave", leave)
    }
  }, [])

  // Overscroll reveal (rantai-page footer-motion.tsx, as is): the wordmark
  // is cropped by the panel's bottom edge. If the visitor keeps scrolling
  // down once the page has ended, the panel stretches (with growing
  // resistance) to show the whole word, and the footer lifts by the same
  // amount so the new space stays in view. When they stop, it settles back.
  useEffect(() => {
    const root = ref.current
    const panel = root?.parentElement
    const footer = root?.closest("footer")
    // Never intercept touch scrolling, even while the footer is offscreen.
    // Safari must be free to handle momentum and its own rubber band.
    if (!root || !panel || !footer || !desktopMotion) return

    let pull = 0 // raw input since the pull started
    let shown = 0 // pixels currently revealed
    let room = 0 // pixels needed to show the whole word
    let frame = 0
    let release: ReturnType<typeof setTimeout> | undefined

    const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - shown - 4

    const measure = () => {
      const word = root.firstElementChild?.getBoundingClientRect()
      const edge = panel.getBoundingClientRect().bottom
      room = word ? Math.max(0, word.bottom - edge) + 40 : 0
    }

    const apply = () => {
      root.style.marginBottom = shown ? `calc(-0.2em + ${shown}px)` : ""
      // How far through the reveal we are, 0 to 1; darkens the "reward" layer.
      // The rubber band only creeps toward its end, so reach full solid
      // colour by about three quarters of the way instead.
      const progress = room ? shown / room : 0
      const solid = Math.min(1, Math.max(0, (progress - 0.1) / 0.65))
      root.style.setProperty("--pull", String(solid))
      footer.style.transform = shown ? `translateY(${-shown}px)` : ""
    }

    const tick = () => {
      // Rubber band: easy at first, then harder the further it goes.
      const goal = room * (1 - Math.exp(-pull / (room * 1.4)))
      shown += (goal - shown) * 0.18
      if (Math.abs(goal - shown) < 0.4) shown = goal
      apply()
      frame = shown !== goal ? requestAnimationFrame(tick) : 0
    }
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(tick)
    }

    /** Returns true when this input was used for the pull. */
    const take = (delta: number) => {
      if (pull === 0) {
        if (delta <= 0 || !atBottom()) return false
        measure()
        if (!room) return false
      }
      pull = Math.max(0, pull + delta)
      clearTimeout(release)
      release = setTimeout(() => {
        pull = 0
        kick()
      }, 180)
      kick()
      return true
    }

    // Capture phase, so the smooth scroller never sees a wheel we used.
    const onWheel = (e: WheelEvent) => {
      if (take(e.deltaY)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener("wheel", onWheel, { capture: true, passive: false })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(release)
      window.removeEventListener("wheel", onWheel, { capture: true })
      root.style.marginBottom = ""
      root.style.removeProperty("--pull")
      footer.style.transform = ""
    }
  }, [desktopMotion])

  const letterClass = "inline-block bg-linear-to-b bg-clip-text text-transparent"
  return (
    <div ref={ref} aria-hidden="true" className={`relative select-none ${className ?? ""}`}>
      <p data-reveal-word className="flex justify-center">
        {Array.from(text).map((char, i) => (
          <span key={`${char}-${i}`} data-reveal="letter" className="inline-block" style={{ "--i": i } as React.CSSProperties}>
            <span data-wave className="relative inline-block">
              <span className={`${letterClass} from-foreground/[0.08] to-transparent`}>{char}</span>
              <span className="absolute inset-0 inline-block text-foreground" style={{ opacity: "var(--pull, 0)" }}>
                {char}
              </span>
              <span data-wave-ink className={`${letterClass} absolute inset-0 from-foreground/[0.42] to-foreground/[0.06]`} style={{ opacity: 0 }}>
                {char}
              </span>
            </span>
          </span>
        ))}
      </p>
    </div>
  )
}

export function BackToTop() {
  return (
    <button
      type="button"
      onClick={() => {
        // rantai-page smooth-scroll.tsx scrollToTop(), its path without Lenis.
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" })
        document.getElementById("main")?.focus({ preventScroll: true })
      }}
      className="group inline-flex items-center gap-2 rounded-full whitespace-nowrap transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--sky) max-sm:min-h-10"
    >
      Back to top
      <span className="grid size-7 place-items-center rounded-full border border-border transition-colors group-hover:border-foreground group-hover:bg-foreground group-hover:text-background">
        <ArrowUp aria-hidden="true" className="size-3.5 transition-transform duration-300 group-hover:-translate-y-0.5 motion-reduce:transition-none" />
      </span>
    </button>
  )
}
