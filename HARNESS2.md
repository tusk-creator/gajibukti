# HARNESS2 — GajiBukti (Terminal 3) — Propose-Probe-Compose

Metode: google-research/harness2 (Propose-Probe-Compose), dipakai sebagai
metode — framework model-backed TIDAK dijalankan (butuh Vertex AI + biaya,
DITAHAN per perintah Mad). Satu siklus per tahap build; tiap siklus dicatat
dengan bukti eksekusi, bukan klaim.

## Siklus 1 — Setup + kontrak TEE + demo-mode app (11 Des 2026)

**PROPOSE:** Bangun GajiBukti dari pola resmi `agent-vault-starter`
(store/check/forget, tenant-base, tanpa HTTP), tapi spesialisasi ke slip
gaji: record minimal (penghasilan, masa kerja, tunggakan, status kerja),
jawaban YA/TIDAK + BAND penghasilan kasar (bukan angka mentah), dan
"DATA TIDAK CUKUP" kalau tidak ada record. Logika demo TypeScript harus
mirror persis logika kontrak Rust (band, batas >=, masa kerja bulan penuh).

**PROBE (bukti eksekusi, semua lokal, NOL biaya API):**
- Rust terinstal: cargo 1.100.1, rustc 1.100.1, target wasm32-wasip2.
- `cargo test`: **20/20 lolos** (validasi record, validasi rules, batas
  ambang inklusif, masa kerja bulan penuh, band 3jt/5jt/10jt/20jt,
  leak-guard: JSON outcome tidak mengandung angka gaji mentah maupun nama
  perusahaan, kunci self-only vs delegated checker).
- `cargo build --release --target wasm32-wasip2`: **gajibukti.wasm 186.187 byte**.
- SDK: `@terminal3/t3n-sdk` 5.47.0 (latest, tanpa pin, sesuai docs).
- Node demo tests: **10/10 lolos** (YA, TIDAK, DATA TIDAK CUKUP, ambang
  batas, policy ditolak, demo-vs-nyata tidak tercampur).
- API smoke (server demo): `/api/health` OK mode DEMO, `/api/check` PASS
  (semua YA, band 5-10jt) + FAIL (TIDAK) + invalid rules ditolak 400,
  dashboard tersaji dengan panel Mode Bukti Privasi.
- `evaluate.py`: **8/8 PASS**, log `evaluate.log`.
- Bug yang ketemu + diperbaiki saat probe (dicatat jujur, bukan disembunyikan):
  1. `fmt::Result` salah ketik di `logic.rs` (seharusnya `Formatter`) — gagal compile, diperbaiki.
  2. Import `./src/check.js` di `server.ts` salah (seharusnya `./check.js`).
  3. `ROOT` dashboard salah satu level (web/ ada di root entry, bukan di app/).
  4. Server lama tidak mati saat kill pid tsx (child node bertahan) → EADDRINUSE di smoke test berikutnya; dibunuh lewat pola `[s]erver.ts`, port dicek bebas sebelum ulang.

**COMPOSE:** Demo-mode app jalan end-to-end dan berperilaku identik dengan
kontrak (logika TS mirror Rust, dibuktikan tes yang sama di kedua sisi).
Skor sementara: kontrak + demo selesai; yang belum ada adalah eksekusi
LIVE (registrasi kontrak di T3N testnet + `check` lewat TEE), dan itu
tergantung kunci API yang hanya bisa diklaim Mad (BLOCKER, lihat PREFLIGHT).
Langkah berikut: klaim kunci → quickstart authenticated call → buat
organisasi → registrasi kontrak → wiring LIVE di `server.ts` → deploy demo
publik → traction.

## Lesson (dari bukti siklus 1)
- Tes leak-guard (angka mentah tidak boleh muncul di JSON outcome) adalah
  tes privasi yang paling berharga — murah ditulis, langsung membuktikan
  janji utama entry.
- Selalu cek port bebas + proses lama sebelum smoke test ulang; `kill` pid
  wrapper tsx tidak membunuh child node.
