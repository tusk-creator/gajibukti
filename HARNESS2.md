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

## Siklus 2 — LIVE di T3N testnet: org + agent + registrasi + wiring (18 Des 2026)

**PROPOSE:** Ikuti walkthrough resmi docs (create-organisation →
register-contract → store/grant/check) dengan script idempotent
(`app/setup-live.ts`): cek `myOrgs()` sebelum buat organisasi (pembuatan
tidak idempotent), agent dibuat lewat org + didanai 5 kredit dari saldo
sendiri, kontrak diregistrasi dari WASM yang sudah ada, map vault dibuat
privat dengan readers/writers = contract_id saja. Wiring LIVE di
`src/live.ts` (store/check/forget via `contracts.execute`), server
mengekspos hanya `check` lewat HTTP — store/forget tidak pernah jadi
endpoint publik.

**PROBE (bukti eksekusi LIVE, testnet, kredit test):**
- Quickstart: `Connected as: did:t3n:d1a553a139e633a19f470b3680eda46c3a2f19be`,
  saldo awal 20.000 kredit.
- Organisasi dibuat: "GajiBukti Tim Muse Mad"
  `did:t3n:4c0b3302f52f6ada50b750db80d99a03855b5fea`. Agent "GajiBukti Checker"
  `did:t3n:321526ed4beef4d699ce7daef8e99d8213aed254` dibuat + didanai 5 kredit
  (ledger seq 31491); kunci agent sekali-tampil langsung masuk `.env`
  (mode 600), tidak pernah dicetak.
- Kontrak terdaftar: `z:d1a553a139e633a19f470b3680eda46c3a2f19be:gajibukti`,
  **contract_id 1316**, versi 0.1.0. Map `gajibukti-vault` dibuat privat,
  ACL hanya kontrak 1316. Bukti: `LIVE-SETUP.json`.
- Smoke LIVE (`app/smoke-live.ts`) **ALL PASS**: forget bersih → check =
  DATA TIDAK CUKUP → store fixture → check YA (semua true, band 5-10jt) →
  check penghasilan ≥10jt = false → leak scan 4 string sensitif nol hasil →
  forget → DATA TIDAK CUKUP → store lagi (state akhir demo) → check YA.
- Server mode LIVE lokal: `/api/health` mode LIVE contract 1316;
  `/api/check` 3/3 dijawab TEE. Satu kegagalan 502 terdiagnosis:
  `Rate limit reached for fuel_per_minute` (rate limit testnet) — retry
  sekali di sesi baru ditambahkan di `live.ts`.
- Regresi lokal tetap hijau: Node test 10/10, `evaluate.py` 8/8 PASS.
- Repo publik https://github.com/tusk-creator/gajibukti (29 file via
  Contents API dari luar folder entry; `.env` terbukti tidak ada di tree).
  Demo statis https://tusk-creator.github.io/gajibukti/ hidup (200, panel
  Mode Bukti Privasi; jawaban DEMO berlabel di browser).
- Bug yang ketemu + diperbaiki saat probe:
  1. `TenantClient` butuh `baseUrl` (`getNodeUrl()`) — error validasi SDK.
  2. Retry membabi-buta membuat agent kedua yatim (kuncinya tidak tersimpan,
     5 kredit terbuang) karena `process.env` tidak disinkronkan setelah
     menulis `.env`. Diperbaiki: sinkron env in-process + retry hanya untuk
     putus transport, bukan error validasi/kontrak.
  3. Server lama bertahan di port (kill wrapper tsx) → EADDRINUSE lagi;
     dibunuh via `fuser -k <port>/tcp`.

**COMPOSE:** Jalur LIVE jalan end-to-end di enclave beneran dengan record
fixture fiktif berlabel jelas; DEMO dan LIVE tidak tercampur (label mode di
setiap respons + badge dashboard mengikuti `/api/health`). Yang belum:
hosting server LIVE durable (butuh akun/token Mad — HF token tim read-only,
Render/Railway butuh akun baru), grant delegasi agent→check di server
publik, onboarding pengguna nyata, traction, video, submit sebelum
24 Des 22:59 WIB.

## Lesson (dari bukti siklus 2)
- Script setup yang menyentuh state tidak-idempotent (org/agent/registrasi)
  wajib idempotent + sinkron env in-process; retry hanya untuk transport.
- Rate limit `fuel_per_minute` testnet nyata — server LIVE harus retry
  terbatas dan dashboard harus jujur saat TEE menolak, bukan mengarang.
- Kunci sekali-tampil (agent) harus ditulis script langsung ke `.env`
  tanpa pernah lewat stdout/log.
