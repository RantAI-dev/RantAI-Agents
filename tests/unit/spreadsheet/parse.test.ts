import { describe, it, expect } from "vitest"
import { detectShape } from "@/lib/spreadsheet/parse"

describe("detectShape", () => {
  it("detects CSV when content starts with non-{, non-[ character", () => {
    expect(detectShape("a,b,c\n1,2,3")).toBe("csv")
  })

  it("detects CSV when content is empty string", () => {
    expect(detectShape("")).toBe("csv")
  })

  it("detects array when content starts with [", () => {
    expect(detectShape('[{"a":1}]')).toBe("array")
  })

  it("detects array with leading whitespace", () => {
    expect(detectShape('   \n  [{"a":1}]')).toBe("array")
  })

  it("detects spec when content is a JSON object with kind=spreadsheet/v1", () => {
    expect(detectShape('{"kind":"spreadsheet/v1","sheets":[]}')).toBe("spec")
  })

  it("falls back to csv when content starts with { but is not a spec", () => {
    expect(detectShape('{"foo":1}')).toBe("csv")
  })

  it("falls back to csv when JSON is malformed", () => {
    expect(detectShape('{"kind":"spreadsheet/v1"')).toBe("csv")
  })
})
