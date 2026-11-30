import { describe, expect, test } from "bun:test"
import {
  citedSourceNumbers,
  normalizeJsonCitations,
  scoreSources,
  selectResponseSources,
  toWireSources,
} from "./source-selection"

describe("source-selection citations & wire formatting", () => {
  test("citedSourceNumbers parses single, chained, comma-separated, and figure citations", () => {
    expect(citedSourceNumbers("Rel memuai [1], lalu [3, 4] dan [2][3] serta [figure:5].")).toEqual([
      1, 3, 4, 2, 5,
    ])
  })

  test("selectResponseSources adds 1-based display_page while keeping 0-based page", () => {
    const scored = scoreSources(
      [
        { title: "IPA VII", section: null, page: 98 },
        { title: "IPS VII", section: null, page: 0 },
        { title: "MTK VII", section: null, page: null },
      ],
      [
        { documentTitle: "IPA VII", section: null, score: 0.9 },
        { documentTitle: "IPS VII", section: null, score: 0.9 },
        { documentTitle: "MTK VII", section: null, score: 0.9 },
      ],
      (c) => c.score,
      0.7,
    )
    const out = selectResponseSources(scored, "A [1] B [2] C [3]", {
      mode: "cited",
      grounded: true,
      ungroundedKeep: false,
    })
    expect(out.map((s) => ({ page: s.page, display_page: s.display_page }))).toEqual([
      { page: 98, display_page: 99 },
      { page: 0, display_page: 1 },
      { page: null, display_page: null },
    ])
  })

  test("normalizeJsonCitations renumbers out-of-order/gapped citations 1..K and strips dangling markers", () => {
    const scored = scoreSources(
      [
        { title: "Buku A", section: null, page: 14 },
        { title: "Buku B", section: null, page: 18 },
        { title: "Buku C", section: null, page: 21 },
        { title: "Buku D", section: null, page: 22 },
      ],
      [
        { documentTitle: "Buku A", section: null, score: 0.9 },
        { documentTitle: "Buku B", section: null, score: 0.8 },
        { documentTitle: "Buku C", section: null, score: 0.95 },
        { documentTitle: "Buku D", section: null, score: 0.92 },
      ],
      (c) => c.score,
      0.7,
    )
    const answer = "Teks deskripsi menggambarkan objek [3, 4]. Juga rinci [1] dan jelas [9]."
    const selected = selectResponseSources(scored, answer, {
      mode: "cited",
      grounded: true,
      ungroundedKeep: false,
    })
    const { text, sources } = normalizeJsonCitations(answer, selected)

    expect(text).toBe("Teks deskripsi menggambarkan objek [1][2]. Juga rinci [3] dan jelas.")
    expect(sources.map((s) => ({ number: s.number, title: s.title, display_page: s.display_page }))).toEqual([
      { number: 1, title: "Buku C", display_page: 22 },
      { number: 2, title: "Buku D", display_page: 23 },
      { number: 3, title: "Buku A", display_page: 15 },
    ])
  })

  test("normalizeJsonCitations strips all stray citations when sources is empty (ungrounded)", () => {
    const { text, sources } = normalizeJsonCitations("Jawaban umum [1] tanpa buku [2].", [])
    expect(text).toBe("Jawaban umum tanpa buku.")
    expect(sources).toEqual([])
  })
})
