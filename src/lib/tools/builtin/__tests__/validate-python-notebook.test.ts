import { describe, it, expect } from "bun:test"
import { validateArtifactContent } from "../_validate-artifact"

const ok = (raw: unknown) =>
  validateArtifactContent(
    "application/python",
    typeof raw === "string" ? raw : JSON.stringify(raw),
  )

describe("validatePython (notebook)", () => {
  it("accepts a minimal valid notebook", async () => {
    const r = await ok({ cells: [{ type: "code", source: "print(1)" }] })
    expect(r.ok).toBe(true)
  })

  it("rejects non-JSON content", async () => {
    const r = await ok("import requests")
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/JSON|cells/i)
  })

  it("rejects forbidden imports per code cell", async () => {
    const r = await ok({ cells: [{ type: "code", source: "import requests\nrequests.get('x')" }] })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/requests/)
  })

  it("rejects input() and open() per cell", async () => {
    const r = await ok({ cells: [{ type: "code", source: "x = input()" }] })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/input/)
  })

  it("warns when no cell has print/show/expression", async () => {
    const r = await ok({ cells: [{ type: "code", source: "x = 1" }] })
    expect(r.ok).toBe(true)
    expect(r.warnings.length).toBeGreaterThan(0)
  })

  it("ignores markdown cells for python checks", async () => {
    const r = await ok({
      cells: [
        { type: "markdown", source: "# Use requests for HTTP" },
        { type: "code", source: "print(1)" },
      ],
    })
    expect(r.ok).toBe(true)
  })
})
