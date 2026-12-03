/**
 * Book passages fit to write practice questions from: explanatory prose only.
 *
 * Questions built from a book's own exercises have no answer in the book
 * (end-of-chapter questions ship without keys), and hand review found sets built
 * that way: "warga Y memaksakan pendapat di rapat RT -> sila ...." was an essay
 * exercise, and a distractor of exercise no. 4 became a key. So exercise blocks
 * and exercise-like sentences are removed before a passage reaches the adapter,
 * and the same cleaned text is what the checks verify against.
 *
 * Ported from the reference mockup (src/lib/bacaan.ts). Plain string
 * operations, no regular expressions, as there: every rule comes from a defect
 * found in hand testing.
 */

/** Collapse all whitespace, line breaks included: PDF extraction breaks lines mid-phrase. */
export function flatten(text: string): string {
  let out = ""
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    out += code <= 32 || code === 160 ? " " : ch
  }
  return out.split(" ").filter((w) => w.length > 0).join(" ")
}

/**
 * Split book text into sentences: a boundary is . ? ! then a space then a
 * capital, so "6.1", "Gambar 6.9b" and "Swt. dan" are not cut. A number before a
 * full stop ("... itu! 5. Pada sebuah rapat") starts a new item rather than
 * ending the previous sentence.
 */
export function splitSentences(text: string): string[] {
  const t = flatten(text)
  const out: string[] = []
  let buf = ""
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    buf += ch
    if ((ch === "." || ch === "?" || ch === "!") && t[i + 1] === " ") {
      const c = t[i + 2] ?? ""
      // Only guard lowercase continuations after '.' (abbreviations like "Swt. dan").
      // After '!' or '?', lowercase tokens (e.g. Japanese romaji vocab lists
      // "gunakan! tabemono ...") always begin a new segment.
      if (ch === "." && c === c.toLowerCase()) continue
      if (ch === ".") {
        let j = buf.length - 2
        let digits = 0
        while (j >= 0 && buf[j] >= "0" && buf[j] <= "9") {
          j--
          digits++
        }
        if (digits >= 1 && digits <= 3 && (j < 0 || buf[j] === " ")) {
          const head = buf.slice(0, j + 1).trim()
          if (head) out.push(head)
          buf = buf.slice(j + 1)
          continue
        }
      }
      out.push(buf.trim())
      buf = ""
    }
  }
  if (buf.trim()) out.push(buf.trim())
  return out
}

/** How often "digit + full stop + space" appears: list markers merged into one sentence. */
function listMarkers(k: string): number {
  let n = 0
  for (let i = 0; i + 2 < k.length; i++) {
    if (k[i] >= "0" && k[i] <= "9" && k[i + 1] === "." && k[i + 2] === " ") n++
  }
  return n
}

/** A sentence that starts with an item number ("5. Pada sebuah rapat RT, ..."). */
function startsWithNumber(k: string): boolean {
  let i = 0
  while (i < k.length && k[i] >= "0" && k[i] <= "9") i++
  return i > 0 && i <= 3 && k[i] === "." && k[i + 1] === " "
}

/** Imperatives that open an exercise or activity, with or without "!". */
const EXERCISE_VERBS = [
  "Jelaskan", "Sebutkan", "Tuliskan", "Buatlah", "Carilah", "Ceritakanlah", "Diskusikan",
  "Perhatikan", "Amatilah", "Isilah", "Pilihlah", "Jawablah", "Lengkapilah", "Bandingkan", "Coba ",
  "Simaklah", "Simak ", "Ucapkanlah", "Ucapkan ", "Dengarkan ", "Kerjakan ", "Bacalah ",
]

/** Publisher/ISBN/author/meta-curriculum boilerplate on Kurikulum Merdeka pages (matched case-insensitively). */
const PUBLISHER_META_MARKERS = [
  "isbn", "penulis :", "penulis:", "penelaah :", "penelaah:", "penyunting :", "penyunting:",
  "ilustrator :", "ilustrator:", "kementerian pendidikan",
  "kemendikdasmen", "kemendikbud", "kemdikbud", "pusat perbukuan", "hak cipta",
  "bukupusbuk.id", "qr code", "tautan audio", "audio 1.", "audio 2.", "audio 3.",
  "audio 4.", "audio 5.", "audio 6.", "audio 7.", "audio 8.", "audio 9.",
  "tujuan pembelajaran", "capaian pembelajaran", "peta materi", "peta konsep",
  "daftar isi", "daftar gambar", "daftar tabel", "learning objectives",
  "materi yang akan dipelajari", "materi utama yang akan dipelajari",
  "pada bab ini kalian akan mempelajari", "di bab ini kamu akan", "di bab ini kalian akan",
  "refleksi akhir", "refleksi diri", "refleksi pembelajaran", "refleksi bab",
  "reflect on your learning",
  "kata pengantar", "buku ini selalu diperbaiki", "saran dan masukan",
  "setelah mempelajari bab ini", "setelah mempelajari materi ini", "setelah mempelajari pelajaran ini",
  "setelah menyelesaikan bab", "setelah menyelesaikan pelajaran",
  "kamu telah selesai menyelesaikan", "kamu sudah menyelesaikan bab",
  "检讨反思", "檢討反思", "jiǎntǎo fansī",
  "teka-teki silang", "teka teki silang",
  "bagaimana pendapatmu mengenai pelajaran", "jumlah bintang yang kau warnai",
  "tingkat kepercayaanmu terhadap kemampuanmu", "tanda centang",
  "pada bab ini, kamu akan", "pada bab ini kalian akan", "pada bab ini, kalian akan",
  "berikut akan disajikan alat, bahan",
  "kalian dapat praktikkan bersama", "jangan lupa mendokumentasikan",
  "berkelompoklah sesuai dengan", "simpanlah gambar atau tangkap layar",
  "kamu akan melakukan kegiatan presentasi",
  "simulasi percakapan", "bermain peran", "role play", "role-play",
  "proyek kelompok", "tugas proyek", "rubrik penilaian",
  "aktivitas berpasangan", "kegiatan berpasangan", "kegiatan berkelompok",
  "lakukanlah simulasi", "lakukan simulasi", "praktikkan percakapan",
  "group activity", "listen carefully to the teacher", "work in pairs", "work in groups",
  "discuss with your friends",
]

/** Non-Latin scripts and target-language dialogue markers preserved for foreign-language subjects. */
const NON_LATIN_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0600-\u06ffāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/
const FOREIGN_QUESTION_RE = /\b(?:desuka|masuka|nandesuka|doudesuka|dokodesuka|itsudesuka|daredesuka|how|what|where|when|why|who|which|do you|does|did|can you|could you|would you|are you|is it|have you|wie|was|wo|woher|comment|combien|ni hao|ma)\b/i
const INDONESIAN_PROMPT_START_RE = /^(?:[a-e]\.\s+|apa(?:kah)?\b|mengapa\b|bagaimana\b|siapa(?:kah)?\b|kapan\b|di\s+mana\b|informasi\s+apa\b|pakaian\s+apa\b|pola\s+apa\b|biasanya\s+apa\b|ketika\s+melihat\b|diskusikan\b|cermatilah\b)/i

/** True when `mapel` is a foreign-language subject (not Bahasa Indonesia / Bahasa Daerah). */
export function isForeignLanguageMapel(mapel: string | null | undefined): boolean {
  const m = (mapel ?? "").trim().toLowerCase()
  return /bahasa\s+(jepang|inggris|korea|mandarin|arab|jerman|prancis|asing)/.test(m)
}

/** True when a passage actually contains target-language material (script, vocab, or expressions). */
export function hasTargetLanguageContent(text: string): boolean {
  if (NON_LATIN_SCRIPT_RE.test(text)) return true
  if (/\b(?:desu|desuka|masu|masuka|masen|watashi|anata|arigatou|ohayou|konnichiwa|oishii|amai|amakunai|karai|nigai|suppai|tabemono|nomimono|yuumei|suki|sukijanai|nihongo|hiragana|katakana|kanji|pinyin|hanzi|hangul|kosakata\s+baru|pola\s+kalimat|ungkapan\s+berikut)\b/i.test(text)) {
    return true
  }
  // English / European language sentences (multi-word English function-word runs)
  const enHits = text.match(/\b(?:the|is|are|was|were|have|has|will|would|could|should|what|where|when|how|you|your|they|their|this|that|with|from|about|please|thank|excuse|hello|good morning|der|die|das|ich|ist|und|vous|est|les|des)\b/gi)
  return (enHits?.length ?? 0) >= 4
}

/** A sentence that is NOT explanatory text. */
export function notExplanation(k: string, opts?: { foreignLanguage?: boolean }): boolean {
  if (EXERCISE_VERBS.some((p) => k.startsWith(p))) return true
  const low = k.toLowerCase()
  if (PUBLISHER_META_MARKERS.some((m) => low.includes(m))) return true
  if (k.includes("....") || k.includes("…")) return true // fill-in-the-blank
  if (k.includes("A.") && k.includes("B.")) return true // multiple-choice options
  if (k.includes("?")) {
    // In foreign-language lessons, target-language dialogue examples ("Nanno juusu desuka?",
    // "How are you?") are core teaching material — keep them while still stripping Indonesian prompts.
    const keepDialogueQ =
      opts?.foreignLanguage === true &&
      !INDONESIAN_PROMPT_START_RE.test(k.trim()) &&
      (NON_LATIN_SCRIPT_RE.test(k) || FOREIGN_QUESTION_RE.test(k))
    if (!keepDialogueQ) return true
  }
  if (k.endsWith("!") || k.includes("! ")) {
    // In foreign-language textbooks, vocab lists often have no period before the next
    // subheading ("tabemono たべもの makanan Pahamilah Bacalah percakapan berikut!").
    // Preserve sentences carrying target-language script instead of deleting the vocab list.
    if (!(opts?.foreignLanguage === true && NON_LATIN_SCRIPT_RE.test(k))) return true
  }
  if (listMarkers(k) >= 2) return true // merged list of tools or steps
  if (startsWithNumber(k)) return true // numbered exercise item
  if (k.includes("(1)") && k.includes("(2)")) return true // statements for a multiple-choice item
  if (k.includes("Apa yang kamu perlukan") || k.includes("Apa yang harus kamu lakukan")) return true
  if (k.includes("Sumber: Dok") || k.includes("Ayo, Kita") || k.includes("Pada bab ini kamu akan")) return true
  if (k.includes("##")) return true // a markdown heading merged into a sentence
  return false
}

/**
 * Markers that really open an end-of-chapter exercise or reflection/meta block,
 * chosen from corpus counts. "Aktivitas", "Tugas" and "Refleksi" alone are too
 * common to cut at; specific reflection/meta headings are safe to cut cleanly.
 */
const EXERCISE_BLOCKS = [
  "Uji Kompetensi", "Rajin Berlatih", "Pilihlah salah satu jawaban",
  "Lembar Kerja Peserta Didik", "Soal Latihan", "Penilaian Akhir",
  "Refleksi Akhir", "Refleksi Diri", "Refleksi Pembelajaran",
  "Peta Materi", "Peta Konsep", "Lembar Refleksi", "Daftar Isi",
  "Teka-teki silang", "Teka-Teki Silang", "Teka teki silang",
]

/** Remove exercise sections from a passage, keeping the explanatory prose. */
export function stripExercises(text: string, opts?: { foreignLanguage?: boolean }): string {
  let t = flatten(text).split("## ").join("").split("##").join("")
  let cut = t.length
  for (const marker of EXERCISE_BLOCKS) {
    const i = t.indexOf(marker)
    if (i >= 0 && i < cut) cut = i
  }
  t = t.slice(0, cut)
  return splitSentences(t).filter((k) => !notExplanation(k, opts)).join(" ")
}

/**
 * Figure chunks arrive as "[Gambar] <caption> — Konteks: <surrounding prose>"
 * or "[Photo]/[Diagram]/[Chart]/[Illustration] ... Context: <prose>".
 * The caption describes an image the student never sees; the context is
 * ordinary book prose. Keep only the context (nothing if there is none).
 */
const FIGURE_PREFIX_RE = /^\[(?:Gambar|Diagram|Photo|Image|Illustration|Chart|Figure)\]/i

export function stripFigureCaption(text: string): string {
  const t = text.trimStart()
  if (!FIGURE_PREFIX_RE.test(t)) return text
  const m = /(?:Konteks|Context)\s*:/i.exec(t)
  return m ? t.slice(m.index + m[0].length).trim() : ""
}

/** Shortest cleaned passage worth a question: the mockup's calibrated floor. */
export const MIN_PASSAGE_CHARS = 350
/** Shorter floor for foreign-language vocabulary/dialogue chunks (often 100-340 chars). */
export const MIN_FOREIGN_PASSAGE_CHARS = 100

/**
 * Clean every passage and keep those with enough prose left. Never returns an
 * empty list when the input had text: if cleaning leaves nothing long enough,
 * the longest cleaned passages are used, and failing that the originals —
 * questions from slightly noisy text beat no questions at all.
 */
export function passagesForPractice<T extends { text: string }>(
  list: T[],
  minOrOpts: number | { min?: number; foreignLanguage?: boolean } = MIN_PASSAGE_CHARS,
): T[] {
  const opts = typeof minOrOpts === "number" ? { min: minOrOpts, foreignLanguage: false } : minOrOpts
  const foreignLanguage = opts.foreignLanguage ?? false
  const min = opts.min ?? (foreignLanguage ? MIN_FOREIGN_PASSAGE_CHARS : MIN_PASSAGE_CHARS)
  const cleaned = list.map((p) => ({
    ...p,
    text: stripExercises(stripFigureCaption(p.text), { foreignLanguage }),
  }))
  let enough = cleaned.filter((p) => p.text.length >= min)
  if (foreignLanguage && enough.length > 0) {
    const targetOnly = enough.filter((p) => hasTargetLanguageContent(p.text))
    if (targetOnly.length >= 2) enough = targetOnly
    else if (targetOnly.length > 0) {
      // Put target-language passages first when only 1 survived
      const rest = enough.filter((p) => !hasTargetLanguageContent(p.text))
      enough = [...targetOnly, ...rest]
    }
  }
  if (enough.length) return enough
  const some = cleaned.filter((p) => p.text.length > 0).sort((a, b) => b.text.length - a.text.length)
  return some.length ? some : list
}
