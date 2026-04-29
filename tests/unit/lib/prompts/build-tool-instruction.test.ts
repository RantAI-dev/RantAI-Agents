import { describe, it, expect } from "vitest"
import { assembleAllArtifactsDetailed } from "@/lib/prompts/artifacts/context"

describe("assembleAllArtifactsDetailed", () => {
  it("includes the full text/document scriptRules section", () => {
    const out = assembleAllArtifactsDetailed()
    // The text/document scriptRules contains the literal Packer.toBuffer
    // line — that is the strongest unique marker that the FULL rules
    // landed (the summary doesn't include it).
    expect(out).toContain("Packer.toBuffer")
  })

  it("includes rules for every registered artifact type", () => {
    const out = assembleAllArtifactsDetailed()
    expect(out).toContain("text/document")
    expect(out).toContain("text/html")
    expect(out).toContain("application/react")
    expect(out).toContain("application/3d")
    expect(out).toContain("application/sheet")
    expect(out).toContain("application/slides")
    expect(out).toContain("application/python")
    expect(out).toContain("application/mermaid")
    expect(out).toContain("application/code")
    expect(out).toContain("text/markdown")
    expect(out).toContain("text/latex")
    expect(out).toContain("image/svg+xml")
  })

  it("separates each type's rules with a horizontal-rule divider", () => {
    const out = assembleAllArtifactsDetailed()
    // 12 types, separated by `---` between adjacent sections → ≥11 dividers
    const dividerCount = (out.match(/\n---\n/g) ?? []).length
    expect(dividerCount).toBeGreaterThanOrEqual(11)
  })
})
