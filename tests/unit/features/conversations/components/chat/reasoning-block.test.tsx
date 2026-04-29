// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest"
import React from "react"
import { render, screen, fireEvent } from "@testing-library/react"

// framer-motion's `motion.*` components apply `initial` styles synchronously
// in jsdom (where animations never tick), leaving elements at opacity:0 /
// height:0 — which jest-dom's `toBeVisible` then rejects. Replace with
// plain pass-through elements so visibility assertions reflect logical
// presence, not animation phase.
vi.mock("framer-motion", () => {
  // Cache the per-tag forwardRef component so React sees a stable element
  // type across renders — otherwise `motion.div` returns a fresh component
  // each access, triggering full unmount/remount of the subtree (and
  // detaching DOM node references the test holds onto).
  const cache = new Map<string, React.ComponentType<Record<string, unknown>>>()
  const passthrough = (tag: string) => {
    const cached = cache.get(tag)
    if (cached) return cached
    const Comp = React.forwardRef<HTMLElement, Record<string, unknown>>(
      function MotionStub(
        { children, initial, animate, exit, transition, ...rest },
        ref,
      ) {
        return React.createElement(tag, { ...rest, ref }, children as React.ReactNode)
      },
    )
    cache.set(tag, Comp as unknown as React.ComponentType<Record<string, unknown>>)
    return Comp
  }
  return {
    motion: new Proxy({}, { get: (_, tag: string) => passthrough(tag) }),
    AnimatePresence: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  }
})

import { ReasoningBlock } from "@/features/conversations/components/chat/reasoning-block"

describe("ReasoningBlock", () => {
  it("renders nothing when text is empty and finished", () => {
    const { container } = render(<ReasoningBlock text="" finished={true} durationMs={0} />)
    expect(container.firstChild).toBeNull()
  })

  it("renders streaming state with spinner and live italic text auto-expanded", () => {
    render(<ReasoningBlock text="Considering options" finished={false} />)
    expect(screen.getByText(/considering options/i)).toBeVisible()
    expect(screen.getByRole("status", { name: /streaming/i })).toBeInTheDocument()
  })

  it("renders finished state collapsed by default with a summary chip", () => {
    render(<ReasoningBlock text="Done thinking" finished={true} durationMs={12340} />)
    // Summary chip visible
    expect(screen.getByRole("button", { name: /reasoned/i })).toBeVisible()
    expect(screen.getByText(/12s/)).toBeInTheDocument()
    // Body text not visible while collapsed
    expect(screen.queryByText("Done thinking")).not.toBeInTheDocument()
  })

  it("expands when the chip is clicked, collapses on second click", () => {
    render(<ReasoningBlock text="Full thoughts" finished={true} durationMs={5000} />)
    const chip = screen.getByRole("button", { name: /reasoned/i })

    fireEvent.click(chip)
    expect(screen.getByText("Full thoughts")).toBeVisible()

    fireEvent.click(chip)
    expect(screen.queryByText("Full thoughts")).not.toBeInTheDocument()
  })

  it("respects defaultExpanded=true on first render", () => {
    render(
      <ReasoningBlock text="Pre-expanded" finished={true} durationMs={3000} defaultExpanded={true} />
    )
    expect(screen.getByText("Pre-expanded")).toBeVisible()
  })

  it("rounds duration to seconds with one decimal under 10s and integer at/above 10s", () => {
    const { rerender } = render(<ReasoningBlock text="x" finished={true} durationMs={3450} />)
    expect(screen.getByText(/3\.5s/)).toBeInTheDocument()
    rerender(<ReasoningBlock text="x" finished={true} durationMs={12340} />)
    expect(screen.getByText(/12s/)).toBeInTheDocument()
  })
})
