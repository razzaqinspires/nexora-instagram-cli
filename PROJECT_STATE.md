# NEXORA Instagram CLI — Project State

Terakhir diperbarui: 16 Desember 2026  
Zona waktu: Asia/Jakarta

## Repository
- Repository: https://github.com/razzaqinspires/nexora-instagram-cli
- Branch kerja: `feature/watermark-space-grotesk-circle`
- Base sebelum perubahan: `75ab0129aa076f049e6c81d8def65de65bb612b7`
- Commit implementasi dan CI terverifikasi: `f0ce5180eb70fb0262d32d446c39172317c6d51e`
- Pull request: https://github.com/razzaqinspires/nexora-instagram-cli/pull/3 (draft, terbuka).

## Status sebelumnya yang dipertahankan
- Pengujian integrasi CLI queue approve/reject tersedia.
- `NEXORA_CONFIG_PATH` mendukung konfigurasi fixture terisolasi dan path tetap dibatasi di root proyek.
- Permission gate per Reel tetap fail-closed: record approved, referensi bukti, attestasi, dan seluruh scope download/edit/watermark/repost wajib ada.
- `pending_approval` bukan status yang dapat diambil worker upload.
- Pengujian lokal pengguna sebelumnya: 114/114 test lulus; antrean kosong.
- CI sebelumnya lulus menurut catatan handoff.

## Implementasi pada pembaruan ini
- Tambah `src/instagram-autopilot-mode.js` untuk mengatur satu iterasi Autopilot dan menguji batas publikasi.
- Tambah opsi `autopilot --dry-run` dan alias `--prepare-only`.
- Mode prepare-only menjalankan pencarian hashtag, inspeksi metadata, deduplikasi, pemeriksaan izin, download, ekstraksi caption, watermark XARVIONEX, dan pembuatan antrean.
- Job baru pada mode dry-run disimpan sebagai `pending_approval`.
- Worker upload tidak dipanggil sebelum maupun sesudah discovery pada mode dry-run.
- Antrean lama tidak dipublikasikan atau dijadwalkan ulang saat mode dry-run aktif.
- Log terminal bertimestamp menandai search, metadata, permission, download, caption, watermark, queue, ringkasan, serta heartbeat polling saat mode kontinu.
- Mode live mempertahankan urutan publikasi sebelum/sesudah discovery.
- Tambah npm scripts `autopilot:dry-run` dan `autopilot:dry-run:once`.

## Batas dan pengamanan
- Media hanya diunduh bila izin eksplisit per Reel valid. Konten publik bukan izin.
- Dry-run bukan simulasi tanpa efek samping: untuk Reel yang telah diizinkan, media benar-benar diunduh dan diproses; file serta job persiapan disimpan lokal.
- Dry-run tidak mengirim media ke Instagram.
- Perintah permission approve mencatat attestasi dan bukti yang direferensikan; program tidak memverifikasi bukti secara independen.
- Perintah approval tidak boleh diklaim owner-only; autentikasi shell lokal belum ditambahkan.
- Tidak ada publikasi Instagram nyata dalam pengujian ini.

## File yang diubah/ditambahkan
- `src/cli.js`
- `src/instagram-autopilot-mode.js`
- `tests/instagram-autopilot-mode.test.js`
- `tests/instagram-autopilot-dry-run.integration.test.js`
- `package.json`
- `PROJECT_STATE.md`

## Verifikasi
- GitHub Actions run [#49782032271](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49782032271) pada commit kode `f0ce5180eb70fb0262d32d446c39172317c6d51e` selesai sukses.
- Node 20: 119/119 tes lulus, 0 gagal; Node 22: 119/119 tes lulus, 0 gagal.
- `npm run check`, `npm audit --audit-level=moderate`, dan diagnosis autentikasi offline lulus pada kedua versi Node.
- Python 3.11, 3.12, dan 3.13: compile, offline tests, dan `pip check` lulus.
- Tes integrasi CLI dry-run membuktikan job queued yang sudah due tetap queued, attempts tetap 0, dan file fixture tetap tersimpan.
- Commit dokumentasi yang memperbarui catatan setelah CI: `401df66c0a3817ad938ffad8799a015a60b6ee03`; pembaruan dokumen terakhir hanya menyelaraskan PROJECT_STATE.md.
- Tidak ada upload Instagram nyata.
- Push langsung ke branch feature; tidak melakukan merge PR.

## Perintah setelah CI lulus
```bash
cd ~/nexora-instagram-cli
git fetch origin
git pull --ff-only origin feature/watermark-space-grotesk-circle
npm ci
npm test
npm run check
npm run autopilot:dry-run:once
```

Untuk memantau Autopilot secara terus-menerus:
```bash
npm run autopilot:dry-run
```
Hentikan dengan Ctrl+C. Job hasil discovery berstatus `pending_approval` dan tidak dikirim ke Instagram.

## Hashtag dan izin
Hashtag default: `#mechine`, `#robotic`, `#engine`, `#ai`, `#coding`. Hanya kandidat dengan izin eksplisit per Reel yang diproses. Kandidat lain dilaporkan sebagai diblokir tanpa download.

## Data pengguna
Jangan menghapus file backup atau data lokal pengguna tanpa persetujuan.


## Perbaikan pencarian DuckDuckGo — 16 Desember 2026

### Diagnosis terverifikasi dari perangkat pengguna
- Node.js Fetch ke `html.duckduckgo.com:443` gagal dengan `ECONNREFUSED`.
- cURL ke host yang sama juga gagal dengan `curl (7) Failed to connect`.
- Resolusi DNS sistem mengembalikan IP `182.23.79.195` dan `139.255.196.196`, yang pada output perangkat dipetakan ke `lamanlabuh.aduankonten.id`.
- Instagram dan Google merespons `HTTP/2 200`; gangguan tidak terlihat sebagai putus internet secara umum.
- `nslookup` tidak tersedia di Termux sehingga kueri DNS resolver alternatif belum dijalankan.
- Kesimpulan: penyebab utama yang teramati adalah resolusi/koneksi jaringan ke host DuckDuckGo, bukan typo timeout atau parser NEXORA. Belum dapat dipastikan apakah ini filtering DNS oleh jaringan/ISP atau konfigurasi resolver tanpa pemeriksaan tambahan dari perangkat.

### Implementasi baru pada branch
- Tambah `src/duckduckgo-search.js`:
  - Urutan endpoint resmi: `html.duckduckgo.com/html/`, `lite.duckduckgo.com/lite/`, lalu `duckduckgo.com/html/`.
  - Parser mendukung markup klasik DuckDuckGo dan markup Lite, termasuk URL redirect `uddg`.
  - Filter host dan tipe konten Instagram tetap dilakukan oleh CLI yang ada.
- `src/cli.js`:
  - Mencoba endpoint resmi DuckDuckGo secara berurutan dengan jeda sesuai `search.requestDelayMs`.
  - Melanjutkan ke Bing dan Google jika semua endpoint DuckDuckGo gagal/tidak menghasilkan link.
  - Mempertahankan kode error jaringan dan menampilkan ringkasan endpoint yang gagal.
  - Fallback Bing/Google mengekstrak tautan Instagram generik jika selector hasil spesifik tidak menemukan hasil.
  - Mengurai redirect Bing `u=a1...` berbasis Base64.
- Tambah `tests/duckduckgo-search.test.js` untuk urutan endpoint, parser klasik, parser Lite/redirect, deduplikasi, dan filter host.
- `package.json`: syntax check mencakup modul baru.

### Commit perubahan
- `9a330b6d693ad97f49fd840e42f0e1fc4ed874df` — modul endpoint/parser.
- `a5b3e07c9045a3cb57c6f4a9e91101ffbb7988df` — pengujian parser.
- `1986cfb393d169da4472e9ce90b36270da36e05f` — integrasi endpoint fallback dan fallback parser.
- `6bd887760b7601178346f7439fd67a9ed9101283` — syntax check modul baru.

### Verifikasi dan batas
- GitHub Actions run [#49790823042](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49790823042) pada head `a8caf6a36c25c3e200130356aa14cc14b2c50ad0` selesai sukses.
- Node 20: 123/123 tes lulus, 0 gagal, 0 skipped; `npm run check`, dependency audit, dan offline auth diagnostics lulus.
- Node 22: syntax check, dependency audit, 123 tes, dan offline auth diagnostics lulus.
- Python 3.11, 3.12, dan 3.13: instalasi dependencies, compile, offline unit tests, dan `pip check` lulus.
- CI membuktikan parser klasik/Lite dan urutan endpoint fallback melalui fixture offline; CI tidak membuktikan endpoint dapat dijangkau dari jaringan ISP pengguna.
- CI tidak dapat membuktikan konektivitas jaringan ISP pengguna. Smoke test Termux tetap diperlukan untuk memastikan apakah subdomain DuckDuckGo alternatif dapat dijangkau.
- Perubahan ini tidak mengubah aturan izin, download, watermark, antrean, maupun publikasi; tidak ada upload Instagram yang dijalankan.
- File backup lokal pengguna tetap tidak disentuh.

### Langkah berikutnya
1. CI untuk implementasi telah lulus pada run #49790823042.
2. Pengguna dapat fast-forward pull branch yang sama dan menjalankan satu smoke test pencarian.
3. Jika seluruh host DuckDuckGo tetap ditolak DNS, perbaikan konektivitas perlu dilakukan pada resolver/jaringan perangkat; kode tidak dapat memperbaiki penolakan koneksi yang terjadi sebelum request mencapai server.
