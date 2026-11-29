# Cakupan per bab (`chapter`) untuk Belajar/Tanya dan Latihan

Tanggal: 2026-11-29 · Cabang: `ugm/elise-v1-fixes`

Ringkasnya: sekarang frontend bisa minta jawaban (chat) atau soal latihan **hanya dari satu bab
buku**. Semua perubahan bersifat tambahan. Request yang tidak mengirim field baru berjalan persis
seperti sebelumnya, dan tidak ada field respons yang dihapus atau diganti namanya.

## 1. Field `id` baru di `GET /api/v1/mapel/chapters`

Setiap entri bab sekarang membawa `id`. Nilai inilah yang dikirim sebagai `chapter`.

```json
{
  "object": "list",
  "mapel": "IPA",
  "data": [
    {
      "id": "cmabc123xyz:bab-2",
      "title": "Zat dan Perubahannya",
      "number": 2,
      "documentId": "cmabc123xyz",
      "documentTitle": "IPA Kelas 7",
      "page": 30,
      "topics": [{ "title": "Wujud Zat", "page": 31 }]
    }
  ]
}
```

Format `id`:

| Bentuk | Kapan dipakai |
|---|---|
| `<documentId>:bab-<number>` | bab punya nomor (kasus normal) |
| `<documentId>:p<page>` | bab tanpa nomor, atau nomor yang sama muncul lagi di buku yang sama (dipakai halaman 0-based) |
| *(tanpa `id`)* | bab tanpa nomor dan tanpa halaman, jadi tidak bisa dipakai sebagai cakupan |

Paling aman, pakai saja `id` dari respons. Kalau perlu menyusunnya sendiri, `documentId` + `":bab-"` +
`number` dari entri yang sama menghasilkan nilai yang sama.

## 2. Field opsional `chapter` di request

### Chat (`POST /api/v1/chat/completions`), asisten Belajar/Tanya

```json
{
  "model": "elise",
  "mapel": "IPA",
  "chapter": "cmabc123xyz:bab-2",
  "messages": [{ "role": "user", "content": "Apa beda mencair dan membeku?" }]
}
```

Kalau `chapter` dikirim, pencarian di knowledge base dibatasi ke bab itu saja. Deteksi mapel otomatis
tidak dijalankan karena bab sudah menentukan bukunya. Respons sama seperti biasa, ditambah satu field
opsional di level atas, di sebelah `grounded` / `retrieval_score` / `mapel`:

```json
{ "...": "...", "grounded": true, "retrieval_score": 0.93, "chapter": "cmabc123xyz:bab-2" }
```

Untuk stream, field `chapter` muncul di frame akhir yang sama dengan `sources` dan `grounded`.

### Latihan (`POST /api/v1/practice/generate`)

```json
{
  "mapel": "IPA",
  "chapter": "cmabc123xyz:bab-2",
  "topics": ["Perubahan wujud zat"],
  "practice_type": "mcq_normal",
  "total_questions": 5
}
```

Materi untuk setiap topik hanya diambil dari bab tersebut. Bentuk respons tidak berubah sama sekali.

`chapter` boleh digabung dengan `mapel` atau `knowledge_base_ids`. Babnya harus berasal dari buku
yang memang boleh dibaca request itu.

## 3. Error

Semua error memakai format yang sudah ada (`{"error": {"message", "type", "code"}}`), sama seperti
error `mapel` yang tidak dikenal.

| HTTP | `type` | `code` | Penyebab |
|---|---|---|---|
| 400 | `invalid_request_error` | `invalid_chapter` | Format `chapter` salah (misalnya hanya `"bab-2"`). |
| 400 | `invalid_request_error` | `unknown_chapter` | Bab tidak ada, **atau** berasal dari buku di luar cakupan API key ini (kelas lain, mapel lain kalau `mapel` dikirim, tenant lain). Pesannya sengaja dibuat sama, supaya field ini tidak bisa dipakai menebak dokumen milik pihak lain. |
| 400 | `invalid_request_error` | `chapter_not_supported` | Buku mapel ini belum dilayani oleh rantai-kb, atau asisten tidak memakai knowledge base. |
| 400 | `invalid_request_error` | `chapter_not_searchable` | Bab tidak punya halaman yang diketahui, atau bukunya belum ada di rantai-kb. |
| 503 | `server_error` | `chapter_unavailable` | rantai-kb sedang tidak bisa dihubungi. Silakan ulangi, atau kirim tanpa `chapter`. |

Catatan penting: request dengan `chapter` **tidak pernah** diam-diam dicari di seluruh mapel. Kalau
babnya tidak bisa dipakai, kami mengembalikan error. Kalau bab valid tapi isinya tidak memuat jawaban,
chat menjawab sebagai *ungrounded* (`grounded: false`, `sources: []`) dan Latihan mengembalikan 422
`topic_not_in_books`, sama seperti kalau buku tidak memuat topiknya.

## 4. Cara kerja di belakang (sekilas)

1. Bab di-resolve ke buku (`documentId`) dan dicek apakah buku itu ada di grup knowledge base request.
2. Rentang halaman dihitung dari halaman bab sampai satu halaman sebelum bab berikutnya di buku yang
   sama (bab terakhir: sampai halaman terakhir buku di rantai-kb). Halaman 0-based, inklusif.
3. Kalau outline rantai-kb (`/v1/documents/:id/structure`, `sections[]`) punya section dengan judul dan
   rentang halaman yang sama (toleransi ±1 halaman), section itu yang dipakai. Kalau tidak ada, dipakai
   `pageRange`.
4. Pencarian ke rantai-kb dikirim dengan `documentIds: [<id dokumen rantai-kb>]` plus `section` atau
   `pageRange`.

## 5. Variabel lingkungan (prod)

| Variabel | Default | Fungsi |
|---|---|---|
| `KB_REMOTE_MAX_PER_DOCUMENT` | tidak di-set (mati) | Bilangan bulat 1–50. Kalau di-set, setiap `/v1/search` ke rantai-kb mengirim `maxPerDocument`, supaya satu buku tidak memenuhi seluruh jawaban. Nilai di luar 1–50 atau bukan bilangan bulat diabaikan (tidak dikirim), karena rantai-kb akan menolaknya dengan 400. Tidak dikirim untuk pencarian per bab, karena di sana semua hasil memang dari satu buku. |

Fitur `chapter` tidak butuh variabel baru. Fitur ini memakai konfigurasi yang sudah ada:
`KB_REMOTE_URL`, `KB_REMOTE_API_KEY`, `KB_REMOTE_ROUTES_FILE` (grup mapel harus `enabled: true`), dan
`KB_CHAPTERS_FILE` (sumber daftar bab yang direkomendasikan).
