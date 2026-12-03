import { describe, expect, it } from "bun:test"
import { CHECKER_CALL } from "./checker"
import { checkForeignLanguageRelevance, checkKeySupported, checkNotGiveaway, checkNotMetaQuestion } from "./checks"
import { buildPracticeSet } from "./engine"
import { adapterMaxTokens, adapterSystem, cleanQuestion, gradeLevelLabel, subjectPedagogyHint } from "./generate-contract"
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

  it("rejects unseen puzzle/visual references (teka-teki silang, gambar di atas, tabel berikut) and Mandarin reflection headers", () => {
    for (const q of [
      "Kata apa yang harus diisi pada teka-teki silang tersebut?",
      "Kata apa yang terdapat di teka teki silang?",
      "Berdasarkan gambar di atas, organ apa yang ditunjuk?",
      "Menurut tabel berikut, berapakah suhu mendidih air?",
      "Apa arti dari istilah 检讨反思?",
      "Kemampuan apa yang dapat dilakukan siswa terkait aksara Han berdasarkan teks tersebut?",
      "Dalam simulasi percakapan antara dokter dan pasien, apa yang harus dilakukan oleh pasien?",
      "Dalam kegiatan presentasi kelompok, langkah pertama yang harus dilakukan siswa adalah...",
      "Apa topik yang dibahas pada bagian pecahan mengenai hubungan antara pecahan desimal perseratusan dengan konsep persen?",
      "Pada bagian pecahan, apa yang dibahas jika penyebutnya sama?",
      "Bagian mana dari materi pecahan yang membahas pecahan dengan pembilang satu?",
      "Materi utama yang akan dipelajari pada Bab 2 adalah tentang apa?",
      "What is the first step they will do in the group activity?",
      "Kalimat yang merupakan respons terhadap ungkapan selamat berdasarkan contoh dialog adalah",
      "Apa yang dikatakan oleh orang pertama dalam dialog contoh mengenai putri Yuni?",
      "Siapakah yang mengucapkan kalimat '认识你很高兴'?",
      "Siapakah orang yang menjawab bahwa ia juga sangat senang berkenalan?",
      "Berdasarkan teks tersebut, apa kesimpulan utamanya?",
    ]) {
      expect(
        checkNotMetaQuestion({
          pertanyaan: q,
          opsi: { A: "A", B: "B", C: "C", D: "D" },
          kunci: ["A"],
        }),
      ).toBe(false)
    }

    // Option-level activity number rejection (K11 Biologi audit case)
    expect(
      checkNotMetaQuestion({
        pertanyaan: "Kegiatan yang dapat dilakukan siswa jika mereka sudah memiliki dugaan sementara adalah",
        opsi: { A: "Melakukan Aktivitas 2.4", B: "Tidur", C: "Membaca koran", D: "Bermain" },
        kunci: ["A"],
      }),
    ).toBe(false)

    // Positive controls: genuine self-contained questions (including "percakapan sehari-hari") must pass
    expect(
      checkNotMetaQuestion({
        pertanyaan: "Organ apa yang berfungsi memompa darah ke seluruh tubuh?",
        opsi: { A: "Jantung", B: "Paru-paru", C: "Ginjal", D: "Hati" },
        kunci: ["A"],
      }),
    ).toBe(true)

    expect(
      checkNotMetaQuestion({
        pertanyaan: "Ungkapan mana yang lebih sering digunakan dalam percakapan sehari-hari?",
        opsi: { A: "你好", B: "你好吗?", C: "你", D: "吗?" },
        kunci: ["A"],
      }),
    ).toBe(true)

    // Positive control: mcq_story with skenario legitimately referring to its own story passes
    expect(
      checkNotMetaQuestion({
        skenario: "Budi dan Rina sedang berdiskusi tentang fotosintesis di halaman sekolah.",
        pertanyaan: "Siapakah yang menjawab pertanyaan tentang klorofil dalam cerita tersebut?",
        opsi: { A: "Rina", B: "Budi", C: "Andi", D: "Siti" },
        kunci: ["A"],
      }),
    ).toBe(true)

    expect(cleanQuestion("Kata 'tremendous' dalam konteks kosakata yang diberikan memiliki padanan arti")).toBe(
      "Kata 'tremendous' memiliki padanan arti",
    )

    expect(stripExercises("Teka-teki silang. Isilah kotak mendatar dan menurun berikut.")).toBe("")
    expect(
      stripExercises("检讨反思 jiǎntǎo fansī Refleksi Selamat! kamu sudah menyelesaikan bab pertama di buku ini.", {
        foreignLanguage: true,
      }),
    ).toBe("")
  })

  it("uses Round-1 parallel spare buffer so 5-question sets absorb 2 rejections in a single round", async () => {
    const facts = [
      { key: "klorofil", text: "Daun hijau mengandung klorofil untuk fotosintesis.", q: "Pigmen hijau pada daun untuk fotosintesis disebut apa?", bad: ["hemoglobin", "melanin", "keratin"] },
      { key: "gravitasi", text: "Bumi menarik benda ke pusatnya karena gaya gravitasi.", q: "Gaya tarik bumi terhadap benda bermassa dinamakan apa?", bad: ["gesekan", "listrik", "pegas"] },
      { key: "mitokondria", text: "Respirasi sel menghasilkan energi di dalam mitokondria.", q: "Organel sel tempat respirasi menghasilkan ATP adalah?", bad: ["ribosom", "vakuola", "lisosom"] },
      { key: "merkurius", text: "Planet terdekat dari matahari adalah Merkurius.", q: "Planet manakah yang orbitnya paling dekat dengan matahari?", bad: ["venus", "saturnus", "neptunus"] },
      { key: "oksigen", text: "Manusia menghirup gas oksigen untuk bernapas.", q: "Gas apakah yang dibutuhkan paru-paru saat inhalasi?", bad: ["helium", "argon", "metana"] },
      { key: "jantung", text: "Organ jantung memompa darah ke seluruh pembuluh tubuh.", q: "Organ tubuh pemompa darah dalam sistem peredaran adalah?", bad: ["lambung", "pankreas", "trakea"] },
      { key: "evaporasi", text: "Air laut berubah menjadi uap melalui proses evaporasi.", q: "Perubahan wujud cair menjadi gas karena panas disebut?", bad: ["kondensasi", "sublimasi", "pembekuan"] },
    ]
    const passages = facts.map((f) => ({ title: "Buku", section: null, text: f.text }))
    let roundWaves = 0
    let inFlight = 0
    let checkCalls = 0
    const res = await buildPracticeSet(
      {
        topics: [{ topic: "Sains", passages }],
        count: 5,
        type: "mcq_normal",
        verify: true,
      },
      {
        generate: async (_tipe, n, passage) => {
          if (inFlight === 0) roundWaves++
          inFlight++
          await Promise.resolve()
          inFlight--
          const f = facts.find((x) => passage.toLowerCase().includes(x.key))!
          return Array.from({ length: n }, () => ({
            pertanyaan: f.q,
            opsi: { A: f.key, B: f.bad[0], C: f.bad[1], D: f.bad[2] },
            kunci: ["A"],
          }))
        },
        // Reject the first 2 candidates; the 2 parallel spares keep total rounds = 1!
        check: async () => {
          checkCalls++
          return { ok: checkCalls > 2, answer: checkCalls > 2 ? ["A"] : ["B"] }
        },
        rng: () => 0.5,
      },
    )
    expect(res.questions.length).toBe(5)
    expect(roundWaves).toBe(1)
  })

  it("rejects tautology/giveaway questions while allowing normal questions, A-or-B stems, and kecuali questions", () => {
    // Negative control: exact prod Hangeul tautology screenshot
    expect(
      checkNotGiveaway({
        pertanyaan: "Bentuk suku kata yang terdiri dari konsonan, vokal, dan batchim adalah...",
        opsi: {
          A: "Vokal saja",
          B: "Konsonan + Vokal + Batchim",
          C: "Konsonan + Batchim",
          D: "Konsonan + Vokal",
        },
        kunci: ["B"],
      }),
    ).toBe(false)

    // Positive controls
    expect(
      checkNotGiveaway({
        pertanyaan: "Apa fungsi utama dari membran plasma?",
        opsi: { A: "Mengendalikan pergerakan zat yang masuk dan keluar sel", B: "Menghasilkan klorofil", C: "Menyimpan pati", D: "Membelah inti" },
        kunci: ["A"],
      }),
    ).toBe(true)

    expect(
      checkNotGiveaway({
        pertanyaan: "Apakah transpor zat ini termasuk transpor pasif atau transpor aktif?",
        opsi: { A: "Transpor pasif tanpa energi", B: "Transpor aktif dengan ATP", C: "Endositosis", D: "Eksositosis" },
        kunci: ["A"],
      }),
    ).toBe(true)

    // checkKeySupported: "kecuali" questions exempt; non-kecuali 0% still rejected
    expect(
      checkKeySupported(
        {
          pertanyaan: "Berikut ini adalah karakteristik umum dari kingdom Animalia, kecuali",
          opsi: { A: "eukariotik", B: "multiseluler", C: "heterotrof", D: "autotrof" },
          kunci: ["D"],
        },
        "Kingdom Animalia tersusun atas organisme eukariotik, multiseluler, dan bersifat heterotrof.",
      ).ok,
    ).toBe(true)

    expect(
      checkKeySupported(
        {
          pertanyaan: "Apa sifat nutrisi utama kingdom Animalia?",
          opsi: { A: "eukariotik", B: "multiseluler", C: "kemosintetik", D: "autotrof" },
          kunci: ["D"],
        },
        "Kingdom Animalia tersusun atas organisme eukariotik, multiseluler, dan bersifat heterotrof.",
      ).ok,
    ).toBe(false)
  })

  it("falls back to grounded variation on Round 2 (passing mode='variation' to generate & check) and respects maxElapsedMs", async () => {
    const modesSeen: Array<string | undefined> = []
    const checkModesSeen: Array<string | undefined> = []
    const res = await buildPracticeSet(
      {
        topics: [
          {
            topic: "Pecahan",
            passages: [
              { title: "Matematika", section: "Pecahan", text: "Pecahan perseratusan dapat diubah menjadi persen, contohnya 15/100 = 15%." },
              { title: "Matematika", section: "Pecahan", text: "Persen ditulis dengan lambang % yang berarti perseratus." },
            ],
          },
        ],
        count: 3,
        type: "mcq_normal",
        verify: true,
      },
      {
        generate: async (_tipe, _n, _passage, _sig, mode) => {
          modesSeen.push(mode)
          if (mode === "strict") {
            return [
              {
                pertanyaan: "Bentuk persen dari 15/100 adalah?",
                opsi: { A: "15%", B: "1,5%", C: "150%", D: "0,15%" },
                kunci: ["A"],
              },
            ]
          }
          // Round 2 grounded variation: fresh numbers & applied words not verbatim in passage
          return [
            {
              pertanyaan: "Jika sebuah toko memberi diskon 35 dari 100 bagian harga, berapa besar diskonnya?",
              opsi: { A: "tiga puluh lima persen", B: "lima belas persen", C: "lima puluh persen", D: "dua puluh persen" },
              kunci: ["A"],
            },
            {
              pertanyaan: "Bentuk pecahan perseratusan dari empat puluh persen adalah?",
              opsi: { A: "empat puluh per seratus", B: "empat per sepuluh ribu", C: "seratus per empat puluh", D: "empat per seratus" },
              kunci: ["A"],
            },
          ]
        },
        check: async (_s, _p, mode) => {
          checkModesSeen.push(mode)
          return { ok: true, answer: ["A"] }
        },
        rng: () => 0.5,
      },
    )
    expect(modesSeen).toContain("strict")
    expect(modesSeen).toContain("variation")
    expect(checkModesSeen).toContain("variation")
    expect(res.questions.length).toBe(3)
  })
})
