import { describe, it, expect } from "vitest"
import { assembleAllArtifactsDetailed } from "@/lib/prompts/artifacts/context"
import { buildToolInstruction } from "@/lib/prompts/instructions"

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

describe("buildToolInstruction — full rules injection", () => {
  it("injects the full text/document scriptRules in non-canvas mode when create_artifact is available", () => {
    const instr = buildToolInstruction(["create_artifact"])
    expect(instr).toContain("Packer.toBuffer")
  })

  it("injects the full rules in auto-canvas mode (canvasMode === true)", () => {
    const instr = buildToolInstruction(["create_artifact"], { canvasMode: true })
    expect(instr).toContain("Packer.toBuffer")
  })

  it("injects the full rules in auto-canvas mode (canvasMode === 'auto')", () => {
    const instr = buildToolInstruction(["create_artifact"], { canvasMode: "auto" })
    expect(instr).toContain("Packer.toBuffer")
  })

  it("does NOT inject extra rules when create_artifact is NOT in the tool list", () => {
    const instr = buildToolInstruction(["web_search", "calculator"])
    expect(instr).not.toContain("Packer.toBuffer")
  })

  it("locked-canvas mode (specific type) only injects that one type's full rules", () => {
    const instr = buildToolInstruction(["create_artifact"], { canvasMode: "text/html" })
    // text/html-specific rules are present
    expect(instr).toContain("text/html")
    // text/document scriptRules are NOT present (no double-inject)
    expect(instr).not.toContain("Packer.toBuffer")
  })
})
