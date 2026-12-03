import { describe, expect, it } from "bun:test"
import { checkNotMetaQuestion } from "./checks"
import { adapterSystem, gradeLevelLabel, subjectPedagogyHint } from "./generate-contract"
import { notExplanation, stripExercises } from "./passages"

describe("practice quality guards (passages, prompt, meta-question filter)", () => {
  it("strips Kurikulum Merdeka chapter-cover ISBN/author boilerplate and audio instructions", () => {
    const raw =
      "KEMENTERIAN PENDIDIKAN, KEBUDAYAAN, RISET, DAN TEKNOLOGI REPUBLIK INDONESIA, 2024. " +
      "Penulis : Eka Fatma Amilia, Raden Bambang Eko Sugihartadi. " +
      "ISBN: 978-634-00-0798-5 (jil. 1 PDF). " +
      "Simaklah infografik dan Audio 7.1 berikut ini. " +
      "Kata sifat oishii dalam bahasa Jepang berarti enak dan digunakan untuk mendeskripsikan rasa makanan."

    expect(notExplanation("ISBN: 978-634-00-0798-5 (jil. 1 PDF).")).toBe(true)
    expect(notExplanation("Penulis : Eka Fatma Amilia.")).toBe(true)
    expect(notExplanation("Simaklah Audio 7.1 berikut.")).toBe(true)

    const cleaned = stripExercises(raw)
    expect(cleaned).not.toContain("ISBN")
    expect(cleaned).not.toContain("Penulis")
    expect(cleaned).not.toContain("Audio 7.1")
    expect(cleaned).toContain("oishii")
  })

  it("adapts grade level (SD/SMP/SMA), mapel, and chapter description in adapterSystem", () => {
    expect(gradeLevelLabel(1).jenjang).toBe("SD/MI")
    expect(gradeLevelLabel(8).jenjang).toBe("SMP/MTs")
    expect(gradeLevelLabel(11).jenjang).toBe("SMA/MA/SMK")

    const sdPrompt = adapterSystem(1, {
      mapel: "Bahasa Indonesia",
      chapterTitle: "Bunyi Apa?",
      chapterDescription: "Memperkenalkan diri dan membaca suku kata bo dan bi.",
    })
    expect(sdPrompt).toContain("guru Bahasa Indonesia")
    expect(sdPrompt).toContain("SD/MI kelas 1")
    expect(sdPrompt).toContain('Fokus materi bab: "Bunyi Apa?" — Memperkenalkan diri')
    expect(sdPrompt).toContain("DILARANG KERAS")

    const jpPrompt = adapterSystem(11, {
      mapel: "Bahasa Jepang",
      chapterTitle: "Rawon Surabaya, Enak",
      chapterDescription: "Rasa makanan dan ungkapan oishii, amakunai, Tabemasuka.",
    })
    expect(jpPrompt).toContain("SMA/MA/SMK kelas 11")
    expect(jpPrompt).toContain("guru Bahasa Jepang")
    expect(subjectPedagogyHint("Bahasa Jepang")).toContain("kosakata/ungkapan")
  })

  it("rejects meta-questions (author, ISBN, audio instruction) and accepts real subject questions (positive + negative control)", () => {
    // Negative controls: must be rejected
    expect(
      checkNotMetaQuestion({
        pertanyaan: "Siapa saja penulis buku Bahasa Jepang: Yatto Dekita Untuk SMA/MA Kelas XI?",
        opsi: { A: "Eka Fatma", B: "Budi", C: "Siti", D: "Ani" },
        kunci: ["A"],
      }),
    ).toBe(false)

    expect(
      checkNotMetaQuestion({
        pertanyaan: "Berapakah nomor ISBN buku tersebut?",
        opsi: { A: "978-634-00-0798-5", B: "978-602-00-0001-1", C: "978-000", D: "123" },
        kunci: ["A"],
      }),
    ).toBe(false)

    expect(
      checkNotMetaQuestion({
        pertanyaan: "Apa yang harus dilakukan siswa setelah mengucap ulang ungkapan pada Audio 7.1?",
        opsi: { A: "Menyimak ilustrasi", B: "Menulis", C: "Membaca", D: "Tidur" },
        kunci: ["A"],
      }),
    ).toBe(false)

    // Positive control: genuine Japanese question must pass
    expect(
      checkNotMetaQuestion({
        pertanyaan: "Ungkapan bahasa Jepang yang digunakan untuk menyatakan bahwa makanan rasanya enak adalah...",
        opsi: { A: "Oishii", B: "Amakunai", C: "Sukijanai", D: "Yuumei" },
        kunci: ["A"],
      }),
    ).toBe(true)
  })
})
