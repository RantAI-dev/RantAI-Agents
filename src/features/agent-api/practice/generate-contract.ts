/**
 * The contract the fine-tuned practice adapter (practice v10e, 8B) was trained
 * on, and its mapping to the product's practice-set shape.
 *
 * One call = one book passage and at most three questions of one type, with a
 * plain teacher system prompt (not the assistant persona). The training data
 * never had more than three questions per prompt; five from one passage came out
 * near-identical. The prompt is "prompt v2" of the reference mockup
 * (IdhamTryCode/Agents-Mockup, src/lib/promptLatihanV2.ts), quoted verbatim: it
 * halved wrong keys against v1 in blind judging.
 *
 * The schema is sent as `response_format: json_schema` (the older `guided_json`
 * is accepted and silently ignored by this vLLM build). Three details matter:
 *  - `skenario` comes FIRST: guided decoding emits keys in property order, and
 *    with the story last every story call degenerated until timeout.
 *  - `kunci` is an array pinned to exactly 1 key (2 for multi).
 *  - the question array is pinned with minItems = maxItems; a merely bounded
 *    array overflowed to its maximum.
 */
import type { PracticeQuestion } from "./types"

export type AdapterTipe = "tunggal" | "cerita" | "multi" | "cerita_multi"

export const isStoryTipe = (tipe?: AdapterTipe): boolean => tipe === "cerita" || tipe === "cerita_multi"
export const isMultiTipe = (tipe?: AdapterTipe): boolean => tipe === "multi" || tipe === "cerita_multi"

/** At most this many questions per adapter call, as in its training data. */
export const MAX_PER_CALL = 3

/** The grade number for the system prompt: "Kelas 8" -> "8". */
export function gradeNumber(kelas: string | number | null | undefined): string {
  return (String(kelas ?? "").match(/[0-9]+/) ?? ["8"])[0]
}

export function gradeLevelLabel(grade: number): { jenjang: string; pedagogy: string } {
  if (grade >= 1 && grade <= 6) {
    return {
      jenjang: "SD/MI",
      pedagogy: "gunakan kalimat pendek, bahasa sederhana, konkret, dan mudah dipahami anak SD",
    }
  }
  if (grade >= 10 && grade <= 12) {
    return {
      jenjang: "SMA/MA/SMK",
      pedagogy: "uji pemahaman mendalam, analisis, dan penerapan konsep tingkat SMA/SMK",
    }
  }
  return {
    jenjang: "SMP/MTs",
    pedagogy: "uji pemahaman konsep dan penerapannya dalam situasi sehari-hari",
  }
}

export function subjectPedagogyHint(mapel: string | null | undefined): string {
  const m = (mapel ?? "").trim().toLowerCase()
  if (!m) return ""
  if (/bahasa\s+(jepang|inggris|korea|mandarin|arab|jerman|prancis|asing)/.test(m)) {
    return (
      " WAJIB menguji kemampuan bahasa target (arti kosakata/ungkapan, pola kalimat, tata bahasa, huruf/aksara, atau pemahaman percakapan dalam bahasa target). " +
      "DILARANG membuat soal pengetahuan umum berbahasa Indonesia tentang tema/judul bab (misalnya menanyakan nama makanan daerah, resep, atau topik budaya tanpa menguji bahasa targetnya)."
    )
  }
  if (/bahasa\s+indonesia/.test(m)) {
    return " Fokuskan soal pada ciri, struktur, tujuan, atau kaidah kebahasaan teks — bukan fakta kesehatan/sosial sambil lalu di dalam contoh teks."
  }
  return ""
}

export interface PracticePromptContext {
  mapel?: string | null
  chapterTitle?: string | null
  chapterDescription?: string | null
}

export function adapterSystem(
  kelas: string | number | null | undefined,
  ctx?: PracticePromptContext,
): string {
  const gNum = gradeNumber(kelas)
  const { jenjang, pedagogy } = gradeLevelLabel(Number(gNum))
  const mapel = ctx?.mapel?.trim()
  const role = mapel ? `guru ${mapel}` : "guru"
  const chTitle = ctx?.chapterTitle?.trim()
  const chDesc = ctx?.chapterDescription?.trim()
  const chapterLine = chTitle
    ? chDesc
      ? `\nFokus materi bab: "${chTitle}" — ${chDesc}`
      : `\nFokus materi bab: "${chTitle}".`
    : ""
  const mapelHint = subjectPedagogyHint(mapel)
  return (
    `Kamu adalah ${role} yang menyusun soal latihan berkualitas untuk siswa ${jenjang} kelas ${gNum} di Indonesia.${chapterLine}\n` +
    `Sesuaikan bahasa dan kedalaman berpikir untuk ${jenjang} kelas ${gNum} (${pedagogy}).${mapelHint}\n` +
    "Prinsip wajib:\n" +
    "1. Soal, pilihan, dan kunci jawaban HANYA boleh berdasarkan materi pelajaran di bacaan. Jangan mengarang fakta di luar bacaan.\n" +
    "2. Uji penguasaan materi inti (konsep, kosakata/tata bahasa/ungkapan, struktur teks, sebab-akibat, perhitungan, atau penerapan nyata).\n" +
    "3. DILARANG KERAS membuat soal tentang outline/daftar isi/subbab (misalnya 'bagian mana yang membahas...', 'materi utama yang akan dipelajari pada bab 2'), tujuan/capaian/output pembelajaran bab, refleksi akhir, peta materi, metadata buku (penulis, penerbit, ISBN, audio/QR code), nomor aktivitas buku ('Aktivitas 2.4', 'group activity'), instruksi tugas/simulasi/roleplay kelas, maupun pertanyaan 'siapa yang mengucapkan kalimat X' dari dialog buku yang tidak terlihat siswa.\n" +
    "4. Setiap soal harus punya jawaban yang pasti: guru yang membaca bacaan itu harus setuju bahwa kunci benar dan semua pilihan lain jelas salah."
  )
}

export const REQUEST_V2: Record<AdapterTipe, string> = {
  tunggal:
    "Buat {n} soal pilihan ganda dengan tepat SATU jawaban benar. Tanyakan hal yang jawabannya hanya satu menurut bacaan.",
  cerita:
    "Buat {n} soal cerita pilihan ganda. Setiap soal diawali 'skenario': cerita singkat tentang situasi sehari-hari yang " +
    "menerapkan isi bacaan, tanpa menyebutkan jawabannya. 'pertanyaan' menanyakan hal tentang skenario itu dan hanya punya " +
    "SATU jawaban benar. Hal yang ditanyakan harus benar-benar muncul di skenario, dan skenario tidak boleh memuat fakta " +
    "ilmiah atau aturan yang tidak ada di bacaan. Pakai nama tokoh yang beragam.",
  multi:
    "Buat {n} soal pilihan ganda dengan tepat DUA jawaban benar. Ambil soal dari bagian bacaan yang menyebut paling sedikit " +
    "dua hal yang berbeda. Dua kunci harus dua hal BERBEDA yang sama-sama disebut bacaan, bukan dua kalimat yang maknanya " +
    "sama. Dua pilihan lainnya harus salah menurut bacaan; jangan memakai anggota lain dari daftar yang sama dengan kunci " +
    "sebagai pilihan salah. Setiap pertanyaan diakhiri '(pilih dua)'.",
  cerita_multi:
    "Buat {n} soal cerita pilihan ganda dengan tepat DUA jawaban benar. Setiap soal diawali 'skenario': cerita singkat " +
    "tentang situasi sehari-hari yang menerapkan isi bacaan, tanpa menyebutkan jawabannya. 'pertanyaan' menanyakan hal " +
    "tentang skenario itu yang memiliki tepat DUA hal BERBEDA yang sama-sama benar menurut bacaan, bukan dua kalimat yang " +
    "maknanya sama. Dua pilihan lainnya harus salah menurut bacaan; jangan memakai anggota lain dari daftar yang sama dengan " +
    "kunci sebagai pilihan salah. Pakai nama tokoh yang beragam. Setiap pertanyaan diakhiri '(pilih dua)'.",
}

export const RULES_V2 =
  "Aturan untuk setiap soal:\n" +
  "- Empat pilihan (A, B, C, D) harus berbeda satu sama lain, baik kata maupun maknanya. Jangan membuat pilihan salah yang " +
  "hanya mengubah sedikit kata dari kunci atau bersinonim dengan kunci.\n" +
  "- Kunci harus disebut jelas di bacaan. Jangan menambahkan keterangan, contoh, angka, atau alasan yang tidak ada di bacaan ke dalam kunci.\n" +
  "- Pilihan yang salah harus masuk akal, tetapi jelas salah menurut bacaan. Pilihan salah tidak boleh berisi hal yang juga benar menurut bacaan.\n" +
  "- Jika bacaan menyebut daftar yang diakhiri 'dan lain-lain', 'dan sebagainya', atau 'dan jenis lainnya', jangan memakai " +
  "anggota lain dari kelompok itu sebagai pilihan salah.\n" +
  "- Jangan menukar isi antarkategori (misalnya nilai satu sila dengan sila lain, atau fungsi satu alat dengan alat lain), " +
  "kecuali bacaan menyatakannya dengan jelas.\n" +
  "- Siswa TIDAK melihat bacaan, dialog contoh, cerita, gambar, tabel, diagram, infografik, atau teka-teki silang dari buku. Setiap soal HARUS 100% bisa dipahami dan dijawab sendiri tanpa melihat buku: DILARANG bertanya 'siapa yang mengucapkan/menjawab X', 'apa yang dikatakan orang pertama dalam dialog', atau menyebut 'menurut bacaan', 'teks tersebut', 'dialog contoh', 'daftar kosakata', 'gambar tersebut', 'tabel di atas', maupun 'teka-teki silang'.\n" +
  "- JANGAN membocorkan kunci jawaban di dalam teks pertanyaan (soal yang kata kunci jawabannya sudah tertulis ulang di pertanyaannya sendiri adalah soal tautologi yang cacat).\n" +
  "- Tulis kalimat biasa di setiap kolom. Jangan menulis tanda kurung kurawal atau potongan soal lain di dalam teks.\n" +
  "- 'kunci' diisi huruf pilihan yang benar."

export function adapterUserMessage(tipe: AdapterTipe, jumlah: number, passage: string): string {
  return `Bacaan:\n[1] ${passage}\n\n${REQUEST_V2[tipe].replace("{n}", String(jumlah))}\n${RULES_V2}`
}

/**
 * Grounded variation prompt used only as a Round-2+ fallback when strict
 * verbatim extraction from book passages came up short. Keeps the question
 * anchored to the concepts, formulas, vocabulary, or grammar patterns in the
 * book passage while allowing fresh applied examples, numbers, or sentences.
 */
export function adapterVariationUserMessage(
  tipe: AdapterTipe,
  jumlah: number,
  passage: string,
  topic: string,
): string {
  const guidance =
    `Berdasarkan konsep, rumus, kosakata, atau pola kalimat pada materi buku topik "${topic}" di atas, ` +
    `${REQUEST_V2[tipe].replace("{n}", String(jumlah))} ` +
    "Kamu BOLEH membuat variasi angka, contoh kalimat baru, atau penerapan situasi sehari-hari yang relevan dengan materi bab tersebut " +
    "(sesuai tingkat kelas dan 100% akurat secara konsep/perhitungan/bahasa), bukan menyalin mentah satu kalimat bacaan. " +
    "Pastikan hanya kunci jawaban yang benar dan tiga pilihan lainnya jelas salah."
  return `Materi buku:\n[1] ${passage}\n\n${guidance}\n${RULES_V2}`
}

/** Token budget per call, scaled to the questions requested and tight enough to
 *  bound degenerate json_schema repetition loops before they stall a batch. */
export function adapterMaxTokens(jumlah: number, tipe?: AdapterTipe): number {
  return isStoryTipe(tipe) ? 180 + 240 * jumlah : 140 + 180 * jumlah
}

export function adapterSchema(tipe: AdapterTipe, jumlah: number) {
  const story = isStoryTipe(tipe)
  const multi = isMultiTipe(tipe)
  const props: Record<string, unknown> = {
    ...(story ? { skenario: { type: "string" } } : {}),
    pertanyaan: { type: "string" },
    opsi: {
      type: "object",
      properties: { A: { type: "string" }, B: { type: "string" }, C: { type: "string" }, D: { type: "string" } },
      required: ["A", "B", "C", "D"],
      additionalProperties: false,
    },
    kunci: {
      type: "array",
      items: { type: "string", enum: ["A", "B", "C", "D"] },
      minItems: multi ? 2 : 1,
      maxItems: multi ? 2 : 1,
    },
  }
  const required = story ? ["skenario", "pertanyaan", "opsi", "kunci"] : ["pertanyaan", "opsi", "kunci"]
  return {
    type: "object",
    properties: {
      soal: {
        type: "array",
        minItems: jumlah,
        maxItems: jumlah,
        items: { type: "object", properties: props, required, additionalProperties: false },
      },
    },
    required: ["soal"],
    additionalProperties: false,
  }
}

export interface AdapterSoal {
  pertanyaan: string
  opsi: Record<string, string>
  kunci: string[]
  skenario?: string
}

const LETTERS = ["A", "B", "C", "D"]

/**
 * Parse the adapter's reply into usable questions.
 *
 * Returns null only when the reply is not JSON or holds no question at all —
 * the caller retries that once. A reply with some malformed questions keeps the
 * good ones: each dropped question is refilled later from another passage, which
 * is cheaper than throwing the whole call away. Questions whose four options are
 * not all different are dropped here (the key would be ambiguous).
 */
export function parseAdapterReply(raw: string, tipe: AdapterTipe): AdapterSoal[] | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  const soal = (data as { soal?: unknown })?.soal
  if (!Array.isArray(soal) || soal.length === 0) return null
  const out: AdapterSoal[] = []
  for (const s of soal as Array<Record<string, unknown>>) {
    const pertanyaan = typeof s?.pertanyaan === "string" ? s.pertanyaan.trim() : ""
    const opsi = s?.opsi as Record<string, unknown> | undefined
    if (!pertanyaan || !opsi || typeof opsi !== "object") continue
    const options: Record<string, string> = {}
    for (const l of LETTERS) {
      const v = opsi[l]
      if (typeof v === "string" && v.trim()) options[l] = v.trim()
    }
    if (Object.keys(options).length !== LETTERS.length) continue
    if (new Set(Object.values(options).map((v) => v.toLowerCase())).size !== LETTERS.length) continue
    const kunci = Array.isArray(s?.kunci) ? (s.kunci as unknown[]).filter((k): k is string => typeof k === "string") : []
    const keys = [...new Set(kunci)].filter((k) => LETTERS.includes(k)).sort()
    if (keys.length !== (isMultiTipe(tipe) ? 2 : 1)) continue
    const skenario = typeof s?.skenario === "string" ? s.skenario.trim() : undefined
    if (isStoryTipe(tipe) && !skenario) continue
    out.push({ pertanyaan, opsi: options, kunci: keys, ...(skenario ? { skenario } : {}) })
  }
  return out
}

/**
 * Options that refer to each other by position ("A dan B benar", "semua
 * jawaban di atas") stop making sense once reordered.
 */
function positional(options: Record<string, string>): boolean {
  return Object.values(options).some((v) =>
    /\b(semua|kedua(nya)?|jawaban)\b.*\b(benar|salah|di atas)\b|\b[A-D]\s+dan\s+[A-D]\b|\bsemua (jawaban|pilihan)\b/i.test(v),
  )
}

/**
 * Reorder the options and move the key with them.
 *
 * The adapter favours one position for the correct answer; a student who
 * notices can score without reading. `rng` is injected so tests are exact.
 */
export function shuffleOptions<T extends AdapterSoal>(soal: T, rng: () => number = Math.random): T {
  if (positional(soal.opsi)) return soal
  const order = [...LETTERS]
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const opsi: Record<string, string> = {}
  const moved: Record<string, string> = {}
  LETTERS.forEach((to, i) => {
    opsi[to] = soal.opsi[order[i]]
    moved[order[i]] = to
  })
  return { ...soal, opsi, kunci: soal.kunci.map((k) => moved[k]).sort() }
}

/**
 * Remove retrieval framing from a question or story. A student sees only the
 * question, so "Menurut bacaan di atas, ..." points at something that is not on
 * screen. Plain string operations on a fixed phrase list, longest first, ported
 * from the mockup (src/lib/soal.ts): measured on 758 training questions it
 * handled 93% of the framed ones and changed none of the 577 clean ones.
 *
 * "sumber" and "teks" are deliberately absent: "berdasarkan sumber bunyi" is a
 * legitimate phrase in music questions.
 */
const SOURCES = [
  "kutipan di atas", "bacaan di atas", "teks di atas", "materi di atas",
  "konteks kosakata yang diberikan", "daftar kosakata yang diberikan", "daftar kosakata",
  "informasi yang diberikan", "kutipan", "bacaan",
]
const LEADS = ["menurut", "berdasarkan", "sesuai dengan", "sesuai", "mengacu pada"]
const FRAMING: string[] = [
  ...LEADS.flatMap((l) => SOURCES.map((s) => `${l} ${s}`)),
  ...SOURCES.flatMap((s) => [
    `yang ada pada ${s}`, `yang ada di ${s}`, `yang disebutkan dalam ${s}`, `yang disebutkan pada ${s}`,
    `yang tertulis pada ${s}`, `pada ${s}`, `dalam ${s}`, `di ${s}`,
  ]),
].sort((a, b) => b.length - a.length)

// " ." is tidied separately below: the mockup's plain " ." -> "." rule also ate
// the space before a fill-in blank ("adalah ...." -> "adalah....").
const TIDY: Array<[string, string]> = [
  ["  ", " "], [" ,", ","], [",,", ","], [" ?", "?"], [" !", "!"], [", ,", ","], ["( ", "("], [" )", ")"],
]

export function cleanQuestion(text: string): string {
  let s = text.trim()
  for (let round = 0; round < 4; round++) {
    const low = s.toLowerCase()
    let pos = -1
    let hit = ""
    for (const f of FRAMING) {
      const i = low.indexOf(f)
      if (i >= 0 && (pos < 0 || i < pos)) {
        pos = i
        hit = f
      }
    }
    if (pos < 0) break
    s = s.slice(0, pos) + s.slice(pos + hit.length)
    for (const [a, b] of TIDY) while (s.includes(a)) s = s.split(a).join(b)
    s = s.replace(/ \.(?!\.)/g, ".").trim()
    while (s.startsWith(",")) s = s.slice(1).trim()
    if (s) s = s[0].toUpperCase() + s.slice(1)
    // Capitalise the first letter of every following sentence.
    let out = ""
    for (let i = 0; i < s.length; i++) {
      out += s[i]
      if ((s[i] === "." || s[i] === "?" || s[i] === "!") && i + 2 < s.length && s[i + 1] === " ") {
        out += " " + s[i + 2].toUpperCase()
        i += 2
      }
    }
    s = out
  }
  return s.trim()
}

export function toPracticeQuestion(
  soal: AdapterSoal,
  index: number,
  multi: boolean,
  extra: { materi: string; pembahasan: string; topic?: string },
): PracticeQuestion {
  return {
    question_id: `q${index + 1}`,
    type: multi ? "mcq_multi" : "mcq_single",
    materi: extra.materi,
    question: soal.pertanyaan,
    ...(soal.skenario ? { scenario: soal.skenario } : {}),
    options: soal.opsi,
    answer_key: multi ? soal.kunci : soal.kunci[0],
    pembahasan: extra.pembahasan,
    ...(extra.topic ? { topic: extra.topic } : {}),
  }
}
