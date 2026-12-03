import { describe, expect, it } from "bun:test"
import { CHECKER_CALL } from "./checker"
import { checkForeignLanguageRelevance, checkNotMetaQuestion } from "./checks"
import { buildPracticeSet } from "./engine"
import { adapterMaxTokens, adapterSystem, gradeLevelLabel, subjectPedagogyHint } from "./generate-contract"
import { isForeignLanguageMapel, notExplanation, passagesForPractice, stripExercises, stripFigureCaption } from "./passages"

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

  it("strips Tujuan Pembelajaran, Refleksi Akhir, Peta Materi, and Photo/Diagram captions while preserving Japanese vocab/dialogues", () => {
    const refleksi =
      "Refleksi Akhir Selamat. Kamu telah selesai menyelesaikan pelajaran bab Rawon Surabaya, Enak. " +
      "Bagaimana pendapatmu mengenai pelajaran bab ini? Jumlah bintang yang kau warnai menunjukkan tingkat kepercayaanmu terhadap kemampuanmu yang sebenarnya!"
    const tujuan =
      "Tujuan Pembelajaran Setelah mempelajari bab ini, kamu dapat menjelaskan rasa makanan dan minuman kesukaanmu. " +
      "Selain itu, kamu dapat memperkenalkan makanan terkenal di daerahmu."
    const peta =
      "Bab 7 Rawon Surabaya, Enak 173 Peta Materi Rawon Surabaya, Enak Rasa Makanan dan Minuman Suka Makanan Ini."
    const takoyaki =
      "Bab 7 Rawon Surabaya, Enak 193 Bagaimana, penasaran dengan cara membuatnya kan? " +
      "Berikut akan disajikan alat, bahan dan cara membuat takoyaki. Kalian dapat praktikkan bersama dengan teman kalian di sekolah. " +
      "Cetakan takoyaki banyak dijual di toko atau online shop. Kuas dipakai untuk membersihkan cetakan dan sumpit untuk membolak-balik takoyaki. " +
      "Tepung takoyaki dan telur dicampur bersama daun bawang serta potongan gurita lalu dipanggang hingga matang keemasan."
    const vocab =
      "Bab 7 Rawon Surabaya, Enak 177 Kosakata Baru Perhatikan kata-kata berikut agar bisa kamu gunakan! " +
      "tabemono たべもの makanan nomimono のみもの minuman kudamono くだもの buah-buahan yasai やさい sayuran " +
      "Pahamilah Bacalah percakapan berikut! Amakunai desu. あまくないです。 Amai desuka? あまいですか。 Dou desuka? どうですか。"
    const dialogue =
      "Pahamilah Bacalah percakapan berikut! Nanno juusu desuka? なんの ジュースですか？ Suika juusu desu. すいか ジュースです。 " +
      "Nanno tabemono desuka? なんの たべものですか？ Rawon desu. Surabaya rawon desu. ラウォンです。"
    const diagram = "[Diagram] Diagram alur pembelajaran tentang rasa makanan. Text in image: Rawon Surabaya"
    const photo = "[Photo] Kumpulan buah warna-warni. Context: nigai にがい karai からい suppai すっぱい amai あまい"

    expect(stripExercises(refleksi)).toBe("")
    expect(stripExercises(peta)).not.toContain("Peta Materi")
    expect(stripExercises(tujuan)).not.toContain("Setelah mempelajari bab ini")
    expect(stripFigureCaption(diagram)).toBe("")
    expect(stripFigureCaption(photo)).toContain("nigai にがい")

    expect(isForeignLanguageMapel("Bahasa Jepang")).toBe(true)
    expect(isForeignLanguageMapel("Bahasa Indonesia")).toBe(false)

    const picked = passagesForPractice(
      [{ text: refleksi }, { text: tujuan }, { text: peta }, { text: takoyaki }, { text: vocab }, { text: dialogue }],
      { foreignLanguage: true },
    )
    // Only the real Japanese vocab/dialogue passages survive; Refleksi, Tujuan, Peta, and Indonesian Takoyaki recipe are dropped.
    expect(picked.length).toBe(2)
    expect(picked.map((p) => p.text).join(" ")).toContain("tabemono たべもの makanan")
    expect(picked.map((p) => p.text).join(" ")).toContain("Nanno juusu desuka?")
    expect(picked.map((p) => p.text).join(" ")).not.toContain("Refleksi Akhir")
    expect(picked.map((p) => p.text).join(" ")).not.toContain("Cetakan takoyaki")
  })

  it("rejects learning-outcome / chapter-meta questions and non-target-language trivia on Bahasa Jepang", () => {
    // Negative controls: real prod failures that must be rejected
    for (const q of [
      "Apa dua kemampuan utama yang akan dikuasai siswa setelah mempelajari bab ini?",
      "Apa yang telah diselesaikan oleh kamu?",
      "Apa topik pelajaran yang telah diselesaikan?",
      "Apa nama makanan khas yang dibahas dalam bab ini?",
      "Kemampuan apa yang dapat dicapai siswa setelah mempelajari materi ini terkait dengan aksara Han?",
      "Buku ini selalu diperbaiki dan diperbarui.",
    ]) {
      expect(
        checkNotMetaQuestion({
          pertanyaan: q,
          opsi: { A: "Opsi 1", B: "Opsi 2", C: "Opsi 3", D: "Opsi 4" },
          kunci: ["A"],
        }),
      ).toBe(false)
    }

    // Foreign-language relevance negative controls (pure Indonesian theme trivia on Bahasa Jepang)
    expect(
      checkForeignLanguageRelevance(
        {
          pertanyaan: "Apa yang menjadi lambang aktualisasi jati diri bagi remaja pada umumnya?",
          opsi: { A: "Gaya berpakaian", B: "Makanan khas", C: "Nilai ujian", D: "Rumah adat" },
          kunci: ["A"],
        },
        "Bahasa Jepang",
      ),
    ).toBe(false)

    expect(
      checkForeignLanguageRelevance(
        {
          pertanyaan: "Rawon adalah makanan khas dari kota mana?",
          opsi: { A: "Surabaya", B: "Bandung", C: "Medan", D: "Makassar" },
          kunci: ["A"],
        },
        "Bahasa Jepang",
      ),
    ).toBe(false)

    // Foreign-language relevance positive controls
    expect(
      checkForeignLanguageRelevance(
        {
          pertanyaan: "Ungkapan bahasa Jepang yang digunakan untuk menyatakan rasa tidak manis adalah...",
          opsi: { A: "Amakunai desu", B: "Amai desu", C: "Karai desu", D: "Nigai desu" },
          kunci: ["A"],
        },
        "Bahasa Jepang",
      ),
    ).toBe(true)

    expect(
      checkForeignLanguageRelevance(
        {
          pertanyaan: "Apa arti kata 'tabemono' (たべもの)?",
          opsi: { A: "Makanan", B: "Minuman", C: "Buah-buahan", D: "Sayuran" },
          kunci: ["A"],
        },
        "Bahasa Jepang",
      ),
    ).toBe(true)

    // Non-foreign subjects are unaffected
    expect(
      checkForeignLanguageRelevance(
        {
          pertanyaan: "Rawon adalah makanan khas dari kota mana?",
          opsi: { A: "Surabaya", B: "Bandung", C: "Medan", D: "Makassar" },
          kunci: ["A"],
        },
        "IPS",
      ),
    ).toBe(true)
  })

  it("does not inline-retry the exact same passage when an adapter call times out", async () => {
    let callsOnPassageA = 0
    const res = await buildPracticeSet(
      {
        topics: [
          {
            topic: "Diriku",
            passages: [
              { title: "Buku", section: null, text: "Passage A yang bikin model timeout." },
              { title: "Buku", section: null, text: "Passage B sehat tentang anggota tubuh manusia." },
            ],
          },
        ],
        count: 1,
        type: "mcq_normal",
        verify: false,
      },
      {
        generate: async (_tipe, _n, passage) => {
          if (passage.includes("Passage A")) {
            callsOnPassageA++
            return { failure: "timeout" }
          }
          return [
            {
              pertanyaan: "Organ untuk melihat adalah?",
              opsi: { A: "Mata", B: "Telinga", C: "Hidung", D: "Kaki" },
              kunci: ["A"],
            },
          ]
        },
        check: null,
        // Deterministic rng so Passage A is picked first
        rng: () => 0.99,
      },
    )
    expect(callsOnPassageA).toBe(1)
    expect(res.adapterTimeouts).toBe(1)
    expect(res.questions.length).toBe(1)
  })
})
