import { describe, expect, it } from "bun:test"
import { CHECKER_CALL } from "./checker"
import { checkNotMetaQuestion } from "./checks"
import { buildPracticeSet } from "./engine"
import { adapterMaxTokens, adapterSystem, gradeLevelLabel, subjectPedagogyHint } from "./generate-contract"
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

    // Reflection checklist question must be rejected
    expect(
      checkNotMetaQuestion({
        pertanyaan: "Apa yang harus dilakukan siswa setelah Bab 3 selesai?",
        opsi: { A: "Mengisi dengan tanda centang", B: "Membaca", C: "Menulis", D: "Tidur" },
        kunci: ["A"],
      }),
    ).toBe(false)
  })

  it("early-stops retries when all passages are exhausted and a round yields zero new unique questions", async () => {
    let calls = 0
    const res = await buildPracticeSet(
      {
        topics: [{ topic: "Diriku", passages: [{ title: "Buku", section: null, text: "Wirya memakai baju putih dan dasi merah ke sekolah setiap hari Senin." }] }],
        count: 5,
        type: "mcq_normal",
        verify: true,
      },
      {
        generate: async () => {
          calls++
          return [
            {
              pertanyaan: "Apa warna baju yang dipakai Wirya?",
              opsi: { A: "Merah", B: "Biru", C: "Putih", D: "Hijau" },
              kunci: ["C"],
            },
          ]
        },
        check: null,
        rng: () => 0.5,
      },
    )
    expect(res.questions.length).toBe(1)
    // Without early-stop on exhausted duplicate passages this burned 3 full rounds (>6 calls);
    // with early-stop it halts right after verifying no new questions emerge.
    expect(calls).toBeLessThanOrEqual(4)
  })

  it("caps adapterMaxTokens by question type and keeps checker timeout tight", () => {
    expect(adapterMaxTokens(3, "tunggal")).toBe(680)
    expect(adapterMaxTokens(3, "cerita")).toBe(900)
    expect(adapterMaxTokens(2, "tunggal")).toBe(500)
    expect(CHECKER_CALL.timeoutMs).toBe(20_000)
  })
})
