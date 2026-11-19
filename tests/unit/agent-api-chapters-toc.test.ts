/**
 * Unit tests for the contents-page (Daftar Isi) fix in the chapter-heading
 * scan — GET /api/v1/mapel/chapters' third-preference source
 * (chaptersFromTextUnits).
 *
 * The live failure (IPA Kelas 7, verified on the UGM corpus): the picker
 * listed chapter 4 "Suhu dan Perubahannya" at page 3 and chapter 5 at page
 * 4 — the table-of-contents pages — because the first line a chapter number
 * matched on was the contents entry, which sits before every chapter in
 * document order.
 *
 * What must hold:
 *  - a TOC page (several chapter headings on one page, with or without their
 *    printed target pages, with or without dot leaders) contributes nothing;
 *  - when a number survives on several pages, the occurrence that OPENS the
 *    chapter wins wherever the contents line sits — even when the contents
 *    is split into single-entry chunks the page rules cannot see;
 *  - the real chapter openings still produce the real pages on their own
 *    (positive control: the fix must not simply suppress everything);
 *  - a chapter whose only occurrence was a dropped contents line is absent,
 *    never invented from a weaker line.
 *
 * Only the pure scan is exercised here (the route plumbing around it is
 * covered by agent-api-chapters.test.ts); prisma/s3/chunk-texts are mocked
 * so the module graph loads without a database or a store.
 */
import { describe, it, expect, vi } from "vitest"

// ── module mocks: only what chapters.ts loads to exist ─────────────────────

vi.mock("@/lib/prisma", () => ({
  prisma: {
    assistant: { findUnique: vi.fn() },
    knowledgeBaseGroup: { findMany: vi.fn() },
    document: { findMany: vi.fn() },
  },
}))

vi.mock("@/lib/s3", () => ({
  downloadFile: vi.fn(),
  uploadFile: vi.fn(),
}))

vi.mock("@/features/agent-api/chunk-texts", () => ({
  listDocumentChunkTexts: vi.fn(),
}))

import { chaptersFromTextUnits } from "@/features/agent-api/chapters"

// ── fixtures ────────────────────────────────────────────────────────────────

/** The reported corpus shape: a Daftar Isi spread over the book's first
 * pages, listing every chapter with its target page. */
const DAFTAR_ISI_UNITS = [
  {
    page: 3,
    text:
      "Daftar Isi\n" +
      "Bab 4 Suhu dan Perubahannya 57\n" +
      "Bab 5 Zat dan Perubahannya 79\n",
  },
  {
    page: 4,
    text:
      "Bab 6 Sistem Tata Surya 103\n" +
      "Bab 7 Iklim dan Cuaca 128\n",
  },
]

/** The chapters' real opening pages. */
const REAL_CHAPTER_UNITS = [
  {
    page: 57,
    text:
      "Bab 4 Suhu dan Perubahannya\n" +
      "Suhu menyatakan derajat kepanasan suatu benda.\n" +
      "Termometer dipakai untuk mengukur suhu.",
  },
  {
    page: 79,
    text:
      "Bab 5 Zat dan Perubahannya\n" +
      "Zat tersusun atas partikel-partikel yang bergerak.",
  },
]

// ── the TOC page rules ──────────────────────────────────────────────────────

describe("chaptersFromTextUnits — contents pages", () => {
  it("the Daftar Isi's target pages do not become chapter pages: the real openings win", () => {
    // The reported failure: chapters 4 and 5 came back at pages 3 and 4.
    const found = chaptersFromTextUnits([...DAFTAR_ISI_UNITS, ...REAL_CHAPTER_UNITS])
    expect(found).toEqual([
      { title: "Suhu dan Perubahannya", number: 4, page: 57 },
      { title: "Zat dan Perubahannya", number: 5, page: 79 },
    ])
  })

  it("a contents page whose entries lost their printed pages dies on the several-clean-headings rule", () => {
    // Numbers stripped by extraction: the page still holds several chapter
    // headings on their own lines, which no real page does.
    const units = [
      { page: 3, text: "Bab 4 Suhu dan Perubahannya\nBab 5 Zat dan Perubahannya" },
      ...REAL_CHAPTER_UNITS,
    ]
    expect(chaptersFromTextUnits(units)).toEqual([
      { title: "Suhu dan Perubahannya", number: 4, page: 57 },
      { title: "Zat dan Perubahannya", number: 5, page: 79 },
    ])
  })

  it("a contents page with classic dot leaders into page numbers dies whole", () => {
    const units = [
      {
        page: 2,
        text:
          "Daftar Isi\n" +
          "Bab 1 Objek IPA dan Pengamatannya .... 1\n" +
          "Bab 2 Pengamatan dan Percobaan .... 15\n" +
          "Bab 3 Klasifikasi Makhluk Hidup .... 40\n",
      },
      { page: 1, text: "Bab 1 Objek IPA dan Pengamatannya\nSegala sesuatu dapat diamati." },
      { page: 15, text: "Bab 2 Pengamatan dan Percobaan\nPengamatan memerlukan alat." },
    ]
    expect(chaptersFromTextUnits(units)).toEqual([
      { title: "Objek IPA dan Pengamatannya", number: 1, page: 1 },
      { title: "Pengamatan dan Percobaan", number: 2, page: 15 },
    ])
  })

  it("chapters that exist only on the dropped contents page are absent, not invented", () => {
    const found = chaptersFromTextUnits([...DAFTAR_ISI_UNITS, ...REAL_CHAPTER_UNITS])
    expect(found.map((c) => c.number)).toEqual([4, 5]) // no phantom Bab 6 / Bab 7
  })
})

// ── the opening-beats-reference rule ─────────────────────────────────────────

describe("chaptersFromTextUnits — a repeated title resolves to its opening", () => {
  it("a single-entry contents chunk (the page rules cannot see it) still loses to the later opening", () => {
    // The Daftar Isi was chunked one entry per piece — each unit holds ONE
    // trailing-numbered heading, so no page-level rule fires. The rank rule
    // must still pick the chapter opening over the earlier contents line.
    const units = [
      { page: 3, text: "Bab 4 Suhu dan Perubahannya 57" },
      { page: 4, text: "Bab 5 Zat dan Perubahannya 79" },
      ...REAL_CHAPTER_UNITS,
    ]
    expect(chaptersFromTextUnits(units)).toEqual([
      { title: "Suhu dan Perubahannya", number: 4, page: 57 },
      { title: "Zat dan Perubahannya", number: 5, page: 79 },
    ])
  })

  it("a running header does not steal the page from the opening", () => {
    const units = [
      ...REAL_CHAPTER_UNITS,
      { page: 63, text: "Bab 4 Suhu dan Perubahannya 64\nPemuaian adalah bertambahnya ukuran." },
    ]
    expect(chaptersFromTextUnits(units)).toEqual([
      { title: "Suhu dan Perubahannya", number: 4, page: 57 },
      { title: "Zat dan Perubahannya", number: 5, page: 79 },
    ])
  })
})

// ── positive control ────────────────────────────────────────────────────────

describe("chaptersFromTextUnits — the real chapters alone (positive control)", () => {
  it("the same opening pages produce the same chapters with no TOC in the book at all", () => {
    // Proves the assertions above describe the REAL pages being kept, not
    // the scan returning nothing it could not mis-place.
    expect(chaptersFromTextUnits(REAL_CHAPTER_UNITS)).toEqual([
      { title: "Suhu dan Perubahannya", number: 4, page: 57 },
      { title: "Zat dan Perubahannya", number: 5, page: 79 },
    ])
  })
})
