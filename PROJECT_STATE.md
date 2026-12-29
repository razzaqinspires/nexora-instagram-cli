# NEXORA Instagram CLI — Project State

Terakhir diperbarui: 17 Desember 2026  
Zona waktu: Asia/Jakarta

## Repository
- Repository: https://github.com/razzaqinspires/nexora-instagram-cli
- Branch kerja: `feature/watermark-space-grotesk-circle`
- Base sebelum perubahan: `75ab0129aa076f049e6c81d8def65de65bb612b7`
- Commit implementasi dan CI terverifikasi untuk filter relevansi: `53cef523bee9be6bfb59b21da283791684529cf2`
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


## Peningkatan Discovery langsung ke Instagram — 16 Desember 2026

### Temuan dari dry-run perangkat
- Setelah perbaikan fallback web, ketiga host DuckDuckGo tetap gagal dari Termux dengan `ECONNREFUSED` / `ETIMEDOUT`.
- Bing dan Google dapat diakses tetapi tidak menghasilkan URL Reel yang dapat diekstrak untuk lima hashtag.
- Dry-run berakhir normal, queue tetap kosong, dan tidak ada upload Instagram.
- Kesimpulan operasional: public-web fallback tidak memadai sebagai jalur utama; pencarian hashtag perlu menggunakan sumber Instagram langsung.

### Implementasi
- Tambah `search_hashtag_reels_batch_with_session()` pada Python core.
- Gunakan API metode `Client.hashtag_medias_reels_v1` yang tersedia pada versi dependency terkunci `instagrapi==3.2.26`.
- Satu Python client/session dipakai untuk seluruh batch hashtag; metadata hasil mencakup shortcode, URL Reel, akun sumber, caption, timestamp, view count, like count, dan comment count.
- Default cooldown 5 detik antarhashtag; dapat diubah lewat `search.authenticatedHashtagDelayMs` (rentang 1–60 detik).
- `search.useAuthenticatedHashtagSearch` default `true`. Jika Python session tidak ada atau fitur dinonaktifkan, Autopilot memakai public-web fallback.
- Hashtag tidak dikenal (`HashtagNotFound`) dicatat sebagai kosong dan pencarian berlanjut ke hashtag berikutnya.
- Rate-limit, challenge, atau error sesi/API lainnya menghentikan batch; tidak ada retry otomatis, rotasi proxy, atau fallback diam-diam setelah error autentikasi.
- Kandidat dari Instagram tetap melewati deduplikasi, validasi metadata/usia, dan permission gate per Reel. Tidak ada download tanpa izin eksplisit.
- Tidak ada perubahan pada worker publikasi atau perilaku Dry-Run.

### File perubahan terbaru
- `python/nexora_instagram_auth/core.py`
- `python/nexora_instagram_auth/cli.py`
- `python/tests/test_instagram_hashtag_search.py`
- `python/tests/test_instagram_hashtag_cli.py`
- `src/instagram-media.js`
- `src/cli.js`
- `config/config.example.json`
- `tests/duckduckgo-search.test.js`
- `src/duckduckgo-search.js`
- `README.md`
- `PROJECT_STATE.md`

### Verifikasi
- CI run [#49794482382](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49794482382) pada commit kode `295b99d11d3813ad218e88ea2f7c612b3c8ef2c8` sukses.
- Node 20: 123/123 tes lulus; Node 22: 123/123 tes lulus; masing-masing 0 gagal dan 0 skipped.
- Python 3.11, 3.12, dan 3.13: masing-masing 32 unit tests lulus, dependency install/compile, dan `pip check` selesai sukses.
- CI memvalidasi metode pencarian dengan fake client/fixture; belum membuktikan koneksi live ke akun Instagram pengguna.
- User-side status terakhir sebelum implementasi direct search: `npm ci` audit 0 vulnerabilities, `npm test` 123/123, dan `npm run check` sukses.
- Live Instagram API belum dijalankan dari sesi lokal pengguna. Jangan klaim hasil Reel live sudah terverifikasi sebelum dry-run perangkat melaporkan `SEARCH MODE: Instagram langsung`.
- Tidak ada Instagram upload nyata.

### Langkah berikutnya
1. Pull fast-forward branch ini di Termux.
2. Jalankan satu kali `npm run autopilot:dry-run:once`.
3. Pastikan log menampilkan `SEARCH MODE: Instagram langsung melalui sesi`. Jika log menampilkan public-web fallback, file sesi Python `auth_ig/instagrapi-settings.json` tidak ada, sesi dinonaktifkan, atau toggle pencarian autentikasi dimatikan.
4. Periksa jumlah Reel yang ditemukan. Dengan permission registry masih kosong, kandidat harus diblokir sebelum download; jangan approve kecuali izin creator benar-benar sudah diperoleh.


## Koreksi pencarian langsung Instagram — 16 Desember 2026

### Diagnosis dari dry-run perangkat
- Pengguna telah memperbarui branch ke `d83c66d` dan melaporkan `npm ci` sukses (0 vulnerabilities), `npm test` 123/123, serta `npm run check` sukses.
- File sesi Python ditemukan dan adapter mengonfirmasi sesi `@xarvionex`.
- Log menunjukkan `SEARCH MODE: Instagram langsung`, tetapi semua lima hashtag menghasilkan 0 Reel tanpa error autentikasi.
- Implementasi saat itu memakai `Client.hashtag_medias_reels_v1`, yaitu jalur legacy hashtag sections.
- Temuan upstream: `instagrapi==3.2.26` juga menyediakan `Client.fbsearch_reels_v2(query)` untuk tab Reels pencarian aplikasi Instagram. Repositori upstream mendokumentasikan endpoint `fbsearch/reels_serp/` dan contoh hasil memakai `reels_serp_modules[].clips[].media`.
- Belum ada bukti bahwa sesi akun pengguna diblokir; tidak ada rate-limit/challenge di log. Nilai 0 sebelumnya bisa berasal dari endpoint legacy yang mengembalikan halaman valid tetapi kosong. Diagnosis akhir perlu menguji Reels SERP baru pada perangkat.

### Implementasi koreksi
- `search_hashtag_reels_batch_with_session()` sekarang memanggil `client.fbsearch_reels_v2("#hashtag")` satu kali per hashtag.
- Parser membaca `reels_serp_modules[].clips[].media` sesuai bentuk respons Reels SERP.
- Tidak lagi menyaring Reel hanya berdasarkan `product_type == clips`; sumber yang dipakai sudah merupakan tab Reels, sehingga filter video menggunakan `media_type == 2` atau keberadaan `video_versions`.
- Metadata mencakup shortcode/URL, creator, caption, timestamp, view/play count, like count, dan comment count.
- Respons menghasilkan `rawClipCount`, `resultCount`, `skippedCount`, serta `status=ok|empty|filtered`.
- Jika `reels_serp_modules` atau struktur module/clip tidak dikenal, fungsi melempar error yang jelas alih-alih mengklaim 0 hasil.
- Item tanpa timestamp valid tidak dimasukkan ke ranking usia.
- Satu Python client/session dipakai pada semua query, jeda default 5 detik antarhashtag tetap berlaku.
- Jalur error rate-limit/challenge tetap fail-closed; tidak ada retry otomatis atau rotasi proxy.
- Permission gate, dry-run, download, watermark, queue, dan worker publikasi tidak diubah.

### File perubahan koreksi
- `python/nexora_instagram_auth/core.py`
- `python/tests/test_instagram_hashtag_search.py`
- `src/cli.js`
- `README.md`
- `PROJECT_STATE.md`

### Commit koreksi
- `d906e27fd5a9b0e1e849c8a2bd0f3142cad75432` — use Reels SERP endpoint.
- `c65088d8a22c2422fb2e9278f608b027df047395` — tests for current Reels SERP parser.
- `2d68f0cb33ffb5104d2b2b653b020e654cd2ac80` — report raw/valid/skipped counts in CLI.
- `4134d5eceb9b780deb9ad8ab5a32d79d05a0d688` — extract play count when view count is absent.
- `97765042454ddfa978d4bf6e9acfea70cedb46a5` — assert play-count extraction.
- `0dfa0fe72083bde7c9a95fbea76592a7974fbc19` — fix hashtag validation regex.
- `59108841afec702d0dd2c8bc4e5a6f3bd6c869c9` — reject malformed SERP modules and missing timestamps.

### Verifikasi dan batas
- Local device live request to Instagram Reels SERP has not yet been performed; do not claim real Reel results until the next Termux dry-run.
- New unit tests use an offline fixture matching the upstream Reels SERP structure.
- GitHub Actions run [#49797413686](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49797413686) for head `fdddbba0a5cef7c2e69dc088fa397efbcf80a1d5` completed successfully.
- Node 20: 123/123 tests passed, 0 failed, 0 skipped. Node 22: 123/123 tests passed, 0 failed, 0 skipped.
- Python 3.11, 3.12, and 3.13: 33 tests passed on each version; dependency installation, compile, and `pip check` passed.
- A fixture test now explicitly verifies that a Reels SERP module with no valid `clips` list fails closed rather than being reported as an empty search.
- One SERP page is requested per hashtag; pagination is intentionally not used in this pass to avoid expanding request volume.
- No live Instagram upload is performed.

### Langkah berikutnya
1. CI is successful on head `5b9a6f22dceb19dcda597dabff8e0047ac6aa060`.
2. Run a fast-forward pull and `npm ci` in Termux.
3. Run only `npm run autopilot:dry-run:once`.
4. Confirm the log says `Instagram Reels SERP` and reports `rawClipCount`, valid videos, and skipped items.
5. If `rawClipCount=0` on all queries, the new run proves the endpoint returned an empty Reels SERP for those queries/account; if raw count is positive but valid video count is zero, inspect the filtering reasons and metadata.
6. The permission registry must continue to block candidates lacking actual creator permission; do not approve content just to test discovery.

### Hasil koreksi Reels SERP
- `d906e27fd5a9b0e1e849c8a2bd0f3142cad75432` — switched authenticated discovery to `fbsearch_reels_v2`.
- `c65088d8a22c2422fb2e9278f608b027df047395` — Reels SERP parsing tests.
- `2d68f0cb33ffb5104d2b2b653b020e654cd2ac80` — raw/valid/skipped result diagnostics.
- `4134d5eceb9b780deb9ad8ab5a32d79d05a0d688` — play count metadata fallback.
- `97765042454ddfa978d4bf6e9acfea70cedb46a5` — play count test.
- `0dfa0fe72083bde7c9a95fbea76592a7974fbc19` — hashtag regex correction.
- `59108841afec702d0dd2c8bc4e5a6f3bd6c869c9` — reject malformed result modules and missing timestamps.
- `5b9a6f22dceb19dcda597dabff8e0047ac6aa060` — current state documentation and CI tracking.
- `baf4a7a548e63a8b96996cb1bc509d1e8a4325f4` — fail closed when a Reels SERP module lacks a valid clips list.
- `98c9768e6bbf48d3fe0ce4fe1f41c032507559b5` — add malformed-module test; first CI run exposed an invalid hashtag fixture.
- `fdddbba0a5cef7c2e69dc088fa397efbcf80a1d5` — fix fixture to use valid hashtag `#missingclips`; latest full CI passed.


## Saved Reels sebagai sumber discovery kedua — 17 Desember 2026

### Hasil diagnosis perangkat pengguna
- Branch aktif: feature/watermark-space-grotesk-circle.
- HEAD lokal yang dilaporkan: c31f321, sama dengan head branch GitHub saat pemeriksaan.
- git status --short hanya menunjukkan tiga file backup lokal yang tidak terlacak; file tersebut wajib dipertahankan.
- Sesi Python terautentikasi sebagai xarvionex.
- Instagram mengembalikan satu koleksi; sampel maksimal 10 item menghasilkan 2 video dan keduanya teridentifikasi sebagai Reel.
- Pemeriksaan ini hanya membaca metadata. Tidak ada media diunduh dan tidak ada unggahan dilakukan.

### Riset search-from-social-kit
- Repository askjakehow/search-from-social-kit adalah kit ingest konten untuk situs milik pengguna, bukan mesin pencari Reel publik/hashtag.
- Adapter Instagram membaca video dari feed akun Business/Creator milik sendiri melalui Graph API dengan Instagram Login dan permission instagram_business_basic.
- Adapter tidak membaca koleksi Saved Reels dan tidak mencari konten akun lain.
- Pola yang relevan hanya normalisasi sumber, identitas sumber stabil, deduplikasi, dan ingest yang idempotent. Stack PostgreSQL/RabbitMQ/Ollama/website generator tidak diadopsi.
- Repository memakai lisensi MIT; referensi: https://github.com/askjakehow/search-from-social-kit

### Implementasi pada branch
- Tambah fungsi metadata-only list_saved_reels_with_session() dengan sesi Python yang sudah ada.
- Prioritaskan ALL_MEDIA_AUTO_COLLECTION; bila tidak tersedia, periksa paling banyak 10 koleksi MEDIA.
- Hanya video bertipe clips dengan shortcode dan timestamp valid yang menjadi kandidat.
- Tambah operasi CLI Python list-saved-reels dan adapter Node listInstagramSavedReels().
- Autopilot menggabungkan kandidat Saved Reels dengan hasil hashtag sebelum deduplikasi, pemeriksaan usia, permission gate, ranking, dan antrean.
- Batas default 20 item (rentang 1–50); sumber dapat dimatikan lewat discovery.savedReels.enabled=false.
- Permission gate tidak berubah. Saved/favorited tidak dianggap sebagai izin untuk mengunduh atau memublikasikan ulang.
- Tidak ada perubahan ke worker upload atau alur watermark.

### Verifikasi
- Pengujian Python baru untuk collection selection, filter Reel, deduplikasi, batas item, dan sesi tersimpan ditambahkan.
- Pengujian CLI untuk operasi list-saved-reels ditambahkan.
- GitHub Actions run [#49929139777](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49929139777) pada commit `748569711582bde37b9735dce56c305c26c51f18` selesai sukses.
- Node.js 20 dan 22: masing-masing 123/123 tes lulus, 0 gagal; dependency audit, syntax check, dan offline auth diagnostics lulus.
- Python 3.11, 3.12, dan 3.13: masing-masing 39/39 tes lulus; compile, instalasi dependency, dan `pip check` lulus.
- Run #106 sebelumnya gagal hanya karena assertion tes CLI memeriksa argumen `limit` sebagai positional; diperbaiki dengan memeriksa keyword argument sebelum run #107 sukses.
- README command diperbaiki agar menjalankan `python/auth_fallback.py` melalui interpreter Python virtualenv.
- Live smoke test Autopilot setelah pull: menunggu hasil perangkat. CI memakai fake client/fixture dan tidak menguji request Instagram live.
- Tidak ada media diunduh atau diunggah selama implementasi.

### Pekerjaan berikutnya
1. Fast-forward pull branch ini di Termux dan jalankan unit test serta `npm run check`.
2. Jalankan dry-run satu kali untuk memastikan dua Saved Reels terdeteksi sebagai kandidat, kemudian tetap diblokir oleh permission gate jika belum ada izin creator yang sesuai.
3. Jangan hapus file backup lokal atau mengubah permission record hanya untuk membuat uji coba berhasil.


## Filter relevansi kandidat — 17 Desember 2026

### Tujuan
- Menyaring kandidat Saved Reels yang tidak berkaitan dengan niche target sebelum permission gate dan download.
- Kedua sumber tetap terpisah: hasil hashtag memakai query hashtag sebagai sinyal relevansi; Saved Reels dinilai dari caption/judul terhadap kata kunci topik.

### Implementasi pada branch
- Tambah `src/instagram-relevance.js` dengan pencocokan deterministik kata/frasa, normalisasi Unicode, batas token utuh, dan status `relevant`, `irrelevant`, atau `uncertain`.
- Hashtag discovery dinilai relevan jika kandidat berasal dari query hashtag yang aktif.
- Saved Reels harus memiliki caption/judul yang cocok dengan set kata kunci atau hashtag discovery; teks kosong menjadi `uncertain`, tanpa kecocokan menjadi `irrelevant`. Keduanya tidak diteruskan.
- Tambah `discovery.relevance.enabled`, `keywords`, dan `minMatches`; konfigurasi lama dimigrasikan tanpa menimpa kata kunci khusus pengguna.
- Filter berjalan sebelum permission gate. Permission gate tetap fail-closed; filter relevansi tidak memberikan izin unduh/repost.
- Tambah test unit untuk source hashtag, caption Saved Reels, frasa, konten tidak relevan, teks kosong termasuk judul fallback generik, batas token AI, threshold, dan filter nonaktif.

### Status verifikasi
- CI GitHub Actions run [#49934185883](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49934185883) pada commit `53cef523bee9be6bfb59b21da283791684529cf2` selesai sukses. Node.js 20 dan 22 masing-masing 133/133 tes lulus; syntax check, dependency audit, dan offline auth diagnostics lulus. Python 3.11, 3.12, dan 3.13 masing-masing 39/39 tes lulus; compile dan `pip check` lulus.
- Judul placeholder seperti `Reel by @username` dan `Instagram Saved Reel` tidak dihitung sebagai teks relevan.
- Smoke test lokal Termux untuk versi 1.23.0 masih menunggu; CI tidak melakukan request live ke Instagram.
- Belum ada media yang diunduh atau dipublikasikan oleh implementasi ini.
- Setelah CI lulus, pengguna perlu fast-forward pull, menjalankan `npm ci`, `npm test`, `npm run check`, lalu satu dry-run.
- PR #3 tetap draft dan tidak di-merge.
- File backup lokal pengguna tetap tidak disentuh.
## Pengujian jalur kandidat relevan dan permission gate — 17 Desember 2026

### Perubahan implementasi
- Ekstrak urutan relevance filter dan permission gate ke modul murni `src/instagram-candidate-gate.js`.
- Urutan tetap: relevansi topik terlebih dahulu, kemudian validasi izin eksplisit per URL Reel.
- Hanya kandidat berstatus `permitted` yang diteruskan CLI ke ranking dan tahap persiapan media.
- Kandidat tidak relevan/tidak pasti dihentikan sebelum pemeriksaan izin; kandidat relevan tanpa izin, izin kedaluwarsa, atau scope tidak lengkap dihentikan sebelum download.
- Modul tidak melakukan request jaringan, download, edit, watermark, antrean, maupun publikasi.
- CLI mempertahankan format log relevansi dan permission yang sudah ada.
- `npm run check` sekarang memeriksa sintaks modul gate baru.

### Fixture pengujian
- Satu kandidat hashtag relevan dengan record izin valid.
- Saved Reel relevan tanpa record izin.
- Saved Reel relevan dengan izin kedaluwarsa.
- Saved Reel relevan dengan scope izin tidak lengkap.
- Saved Reel tidak relevan.
- Saved Reel tanpa metadata caption/judul yang dapat dinilai.
- Pengujian juga memeriksa bahwa input tidak dimutasi.
- Seluruh data berupa URL dan record fixture; tidak menggunakan permission store atau media pengguna.

### File perubahan
- `src/instagram-candidate-gate.js` (baru)
- `tests/instagram-candidate-gate.test.js` (baru)
- `src/cli.js`
- `package.json`
- `PROJECT_STATE.md`

### Status verifikasi dan batas
- Implementasi sudah dikirim ke branch kerja.
- CI GitHub Actions run [#49935741444](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49935741444) pada commit kode `9c40e72d1724315f4dcc1120949e17669eeab6ed` selesai sukses.
- Node.js 20 dan 22 masing-masing 135/135 tes lulus, 0 gagal; syntax check, dependency audit, dan offline auth diagnostics lulus.
- Python 3.11, 3.12, dan 3.13 masing-masing 39/39 tes lulus; compile dan `pip check` lulus.
- Pengujian Termux untuk commit terbaru setelah fast-forward pull masih menunggu.
- Tes fixture tidak menghubungi Instagram, tidak mengunduh media, dan tidak menjalankan worker publikasi.
- PR #3 tetap draft dan belum di-merge.
- Ketiga file backup lokal pengguna wajib dipertahankan.
### Verifikasi Termux pengguna — 17 Desember 2026
- Pengguna berhasil `git pull --ff-only`; branch lokal fast-forward dari `370b701` ke `bd9fb91`.
- `npm ci` selesai dan audit melaporkan 0 vulnerabilities.
- `npm test`: 135/135 lulus, 0 gagal, 0 skipped.
- `npm run check`: selesai sukses, termasuk syntax check `src/instagram-candidate-gate.js`.
- `git status -sb` menunjukkan branch sinkron dengan origin; tiga file backup lokal yang tidak terlacak tetap utuh.
- HEAD lokal dan origin: `bd9fb91` (`docs(state): record candidate gate CI success`).
- Belum menjalankan `permission status` atau Autopilot dry-run pada tahap verifikasi ini; tidak ada request live Instagram dan tidak ada publikasi.


## Kebijakan Saved Reels tanpa relevance filter dan pelacakan publikasi — 17 Desember 2026

### Perubahan pada branch
- Saved Reels melewati pemeriksaan relevansi topik; seluruh kandidat Saved Reels dengan metadata video/timestamp valid langsung menuju permission gate.
- Saved Reels juga tidak dibatasi jendela usia discovery hashtag 30 hari. Kandidat hashtag tetap memakai relevance filter dan batas usia konfigurasi.
- Permission gate tetap wajib untuk Saved Reels: status izin harus approved, bukti izin dan pemberi izin tercatat, serta scope download/edit/watermark/repost lengkap dan belum kedaluwarsa. Menyimpan Reel tidak dianggap sebagai izin repost.
- Deduplikasi memakai riwayat URL yang sudah berhasil dipublikasikan dan job antrean yang masih aktif. Reel published tidak diproses ulang; job aktif tidak dibuat ulang.
- Job menyimpan field source untuk membedakan sumber hashtag dan Saved Reels.
- Ringkasan progres menampilkan total Reel unik, jumlah dan persentase sudah diposting, masuk antrean/disiapkan, menunggu izin, ditunda ke siklus berikutnya, dan gagal.
- Mode live menyiapkan job queued yang dipublikasikan otomatis sesuai slot scheduler tanpa persetujuan antrean manual. Dry-run tetap tidak mengunggah dan job baru berstatus pending_approval.

### Pengujian
- Fixture candidate-gate membuktikan Saved Reel tanpa kecocokan keyword tetap mencapai permission gate, tetapi tidak lolos tanpa izin valid.
- Fixture discovery membuktikan Saved Reel berusia lebih dari 30 hari tetap dapat diperingkatkan ketika includeOlder aktif.
- Tidak ada request live Instagram, download media, atau publikasi sungguhan selama pengujian.
- Status CI dan verifikasi Termux: menunggu hasil setelah commit implementasi.
- Tiga file backup lokal pengguna tetap tidak disentuh.

- Follow-up hardening: Saved Reels are ordered before hashtag candidates when applying the per-run preparation limit; successful URL history is retained up to the existing 20,000-entry validation ceiling to reduce repeat processing.

## Hashtag discovery empty-result fallback — 17 Desember 2026

### Implementasi
- Branch kerja: `feature/watermark-space-grotesk-circle`.
- Perubahan discovery pada `src/cli.js`: hasil pencarian autentikasi yang kehilangan grup hashtag atau berstatus `empty`/`filtered` sekarang mencoba public search untuk hashtag tersebut.
- Kandidat dari public search tetap melewati `inspectCandidateVideo()`; metadata autentikasi tidak diasumsikan tersedia.
- Error dari pencarian autentikasi tetap menghentikan siklus discovery tanpa fallback, sehingga challenge, kegagalan sesi, dan rate limit tidak disamarkan sebagai hasil kosong.
- Status autentikasi yang tidak dikenal tidak memicu fallback otomatis.
- Kebijakan fallback dipisahkan ke `src/instagram-discovery-fallback.js`.
- Test baru: `tests/instagram-discovery-fallback.test.js`.
- `npm run check` memeriksa sintaks modul fallback.

### Git dan verifikasi
- Commit branch terbaru saat pencatatan: `40da438364b4bc4bb7c66a0a6c5bcbe7cc72a3fe`.
- Commit implementasi CLI: `d3aeaaeff13507dbed8b510b7013de59c6ddfee5`.
- Commit modul fallback: `5823fc6aa6692a1bd42f3687df6159359c8a6d23`.
- Commit test: `55e3f1f8754f51cd47d2567a905400cd69576eca`.
- Commit pemeriksaan sintaks: `40da438364b4bc4bb7c66a0a6c5bcbe7cc72a3fe`.
- CI run #123 (50008238242) pada commit kode 40da438364b4bc4bb7c66a0a6c5bcbe7cc72a3fe selesai sukses: job Node.js 20 dan 22 serta Python 3.11, 3.12, dan 3.13 seluruhnya berhasil. Dependency audit, syntax check, unit tests, offline auth diagnostics, compile, dan pip check pada job terkait berhasil.
- Test lokal dan Termux belum dijalankan dalam sesi ini.
- Tidak ada request publikasi Instagram atau upload nyata selama implementasi.
- PR #3 tetap terbuka; tidak di-merge.
- File backup lokal pengguna tidak disentuh.

### Berikutnya
1. Tunggu hasil CI run #123 dan perbaiki bila ada kegagalan.
2. Lakukan fast-forward pull di Termux, jalankan `npm ci`, `npm run check`, dan `npm test`.
3. Lanjutkan penguatan provider hashtag tambahan hanya setelah fallback ini lulus verifikasi.

- Follow-up dokumentasi: commit 8cd1cce21af10b425253476fb4e09422975287bb mencatat hasil CI; tidak mengubah kode runtime.


## Klasifikasi status public search — 17 Desember 2026

### Perubahan
- Public search kini menyimpan hasil per provider sebagai status terstruktur: `found`, `no_results`, `source_unavailable`, atau `network_error`.
- HTTP response non-2xx diberi kode eksplisit `HTTP_<status>`, sehingga penolakan atau pembatasan sumber tidak disamakan dengan hasil pencarian kosong.
- DuckDuckGo, Bing, dan Google dilaporkan per provider beserta kode/status dan jumlah hasil jika tersedia.
- CLI pencarian biasa dan fallback hashtag Autopilot menampilkan status akhir serta rincian tiap sumber.
- Kompatibilitas `failures` string dipertahankan untuk pemanggil yang sudah ada.
- Tidak ada perubahan pada provider Instagram utama, permission gate, download, watermark, antrean, atau worker publikasi.

### Pengujian
- Test unit baru untuk klasifikasi HTTP 429, error koneksi, timeout, hasil kosong, sumber tidak tersedia, dan ringkasan status gabungan.
- Verifikasi CI dan test lokal Termux menunggu setelah commit.
- Tidak ada request Instagram live, download media, atau publikasi selama perubahan ini.

- Koreksi review implementasi: regex klasifikasi kode HTTP diperbaiki agar mengenali `HTTP_403`, `HTTP_429`, dan status HTTP lain dengan benar. Commit: `ec33128a6609cc664714931d029fa8e424bad529`. CI untuk perubahan ini masih perlu dikonfirmasi; test Termux belum dijalankan.


## Perbaikan ketepatan status hasil public search — 17 Desember 2026

- Hasil parser Bing/Google tanpa URL Instagram yang dapat diekstrak kini diberi status `NO_EXTRACTABLE_RESULTS`, bukan klaim `NO_RESULTS`.
- DuckDuckGo yang berhasil menerima HTML tetapi tidak mengekstrak URL Instagram juga memakai `NO_EXTRACTABLE_RESULTS`.
- Kombinasi kegagalan jaringan dan kegagalan ekstraksi diringkas sebagai `PARTIAL_UNAVAILABLE`.
- `NO_RESULTS` dipertahankan hanya untuk hasil kosong yang secara eksplisit dinyatakan provider.
- Test unit mencakup klasifikasi baru dan kasus campuran yang sama dengan log dry-run pengguna.
- Belum ada pengujian live atau publikasi Instagram; verifikasi CI dan Termux menunggu.


## Penemuan Reel terbaru dan metadata rinci — 17 Desember 2026

### Kondisi awal terverifikasi
- Session pengguna terautentikasi sebagai `@xarvionex`.
- Untuk lima hashtag yang diuji, `fbsearch_reels_v2()` mengembalikan `status=ok` tetapi `reels_serp_modules=[]`, `has_more=false`, dan tanpa cursor.
- `hashtag_medias_top()`, `hashtag_medias_recent()`, dan `hashtag_medias_reels_v1()` masing-masing menghasilkan 0.
- High-level recent/top pada SDK versi 3.2.26 menggunakan private/mobile path. Path yang belum diuji sebelumnya adalah `hashtag_medias_paginated_gql()`.
- Dokumentasi dan source tag `instagrapi 3.2.26` mengonfirmasi metode paginated GraphQL, field Media counters, serta Insights hanya untuk akun business/professional.

### Perubahan implementasi
- Menambahkan operasi CLI read-only `discover-recent-hashtag-reels`.
- Jalur pertama menggunakan `hashtag_medias_paginated_gql()` dengan cursor milik GraphQL; fallback kedua menggunakan `hashtag_medias_paginated_v1(..., tab_key="clips")`.
- Candidate disaring menjadi media video bertipe `clips`, hanya dalam rentang usia yang diminta, dideduplikasi dengan shortcode, dan diurutkan terbaru.
- Candidate terpilih diperkaya melalui `media_info(..., use_cache=False)` untuk URL, caption, creator, timestamp, views/plays, likes, dan komentar jika tersedia.
- `like_count=-1` atau hidden-count flag dipertahankan sebagai unavailable, bukan dianggap nol.
- Total saves hanya dibaca melalui `insights_media()` untuk media milik akun yang sedang terautentikasi. Untuk media publik milik akun lain, `saveCount=null` dan `saveCountStatus=not_exposed_for_public_media`; `viewerHasSaved` adalah boolean milik viewer, bukan jumlah saves.
- Menambahkan pagination, bounded request delay, batas usia, status sumber, dan penghentian setelah rate-limit/challenge.
- Operasi terpisah ini tidak mengubah pipeline Autopilot, permission gate, downloader, watermark, queue, atau upload.

### Pengujian
- Test offline untuk pagination dan urutan terbaru, filter Reels dan usia, metadata counters, private/public save-count distinction, hidden likes, validasi input, serta no-login behavior.
- Hasil live dari session pengguna masih menunggu. Jangan menyebut discovery berhasil sebelum hasil live memuat kandidat dan URL valid.
- Tidak ada download atau publikasi Instagram selama implementasi.


### Review refinement — read-only integrity and metadata completeness
- The diagnostic no longer persists updated client settings to the user's local Instagram session file.
- Output now includes total complete and partial metadata counts, and `sessionPersisted=false`.
- Unit tests explicitly assert that no session settings are written.
- CLI interruption output was corrected to print a real newline.

## Verifikasi Termux dan diagnosis endpoint hashtag — 17 Desember 2026

### Git dan kondisi lokal
- Branch aktif: `feature/watermark-space-grotesk-circle`.
- Sebelum pull, HEAD lokal `20192cd`; remote telah maju ke `c943ae1`.
- Pengguna menjalankan `git pull --ff-only origin feature/watermark-space-grotesk-circle`; fast-forward berhasil ke `c943ae1` (`docs(state): record read only metadata scan refinement`).
- Setelah pull, HEAD lokal dan `origin/feature/watermark-space-grotesk-circle` sama-sama `c943ae1`.
- `git status -sb` menunjukkan tidak ada perubahan pada file terlacak. Tiga backup lokal tetap untracked dan harus dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- Tidak ada backup atau data pengguna yang dihapus.

### Hasil pengujian lokal
- `npm run check`: sukses; seluruh target syntax check JavaScript lulus.
- `npm test`: 147/147 lulus, 0 gagal, 0 skipped.
- Python unittest seluruh suite: 44/44 lulus.
- Hasil ini memverifikasi syntax dan perilaku unit/integrasi offline pada working tree lokal setelah fast-forward.

### Hasil diagnosis live Instagram
- Sesi terdeteksi terautentikasi sebagai `@xarvionex`; dependency `instagrapi 3.2.26`.
- Pemeriksaan Reels SERP untuk `#mechine`, `#robotic`, `#engine`, `#ai`, dan `#coding`: semua respons `API_STATUS=ok`, `has_more=false`, `reels_serp_modules=[]`, tanpa clip, page index, atau cursor.
- Pengujian `hashtag_medias_top()`, `hashtag_medias_recent()`, dan `hashtag_medias_reels_v1()` untuk `#robotic`, `#engine`, dan `#coding`: seluruhnya mengembalikan list kosong.
- Operasi read-only `discover-recent-hashtag-reels` pada tiga hashtag mengembalikan `ClientUnauthorizedError` HTTP 401 pada provider `public_graphql_recent`; fallback `private_mobile_clips` menghasilkan 0 kandidat.
- Ringkasan live: `metadataCompleteCount=0`, `metadataPartialCount=0`, `publishingPerformed=false`, `sessionPersisted=false`.
- Tidak ada Reel yang ditemukan oleh percobaan tersebut. Ini tidak membuktikan hashtag tidak memiliki Reel; status endpoint GraphQL adalah unauthorized dan jalur mobile menghasilkan kosong.
- Tidak ada login ulang, penggantian session, download media, perubahan koleksi Saved Reels, atau publikasi Instagram.

### Interpretasi dan batas
- Autentikasi akun yang berhasil tidak menjamin setiap endpoint pencarian dapat diakses.
- HTTP 401 pada GraphQL harus dipertahankan sebagai kegagalan akses `unauthorized`, bukan dinormalisasi menjadi hasil pencarian `empty`.
- Respons SERP `ok` dengan daftar module kosong tetap dicatat sebagai respons kosong dari endpoint tersebut; jangan menyimpulkan bahwa Instagram tidak memiliki konten untuk hashtag itu.
- Jangan menyimpulkan shadowban, account restriction, IP ban, atau penyebab jaringan tertentu tanpa bukti independen.
- Tidak ada alasan untuk meminta login ulang atau menghapus/mengganti file session berdasarkan hasil ini.
- Permission gate per Reel tetap fail-closed; konten publik atau Saved Reel tidak otomatis memberi izin download, edit, watermark, atau repost.

### Status dan pekerjaan berikutnya
- Selesai: fast-forward pull, Node syntax check, 147 Node tests, dan 44 Python tests.
- Terverifikasi terbatas: live discovery berjalan dan mengungkap HTTP 401 pada GraphQL serta hasil kosong pada fallback mobile.
- Belum selesai: perbaikan klasifikasi error provider dan evaluasi jalur discovery alternatif yang didukung secara sah, tanpa mengakali access controls.
- Berikutnya: audit penanganan exception pada `discover_recent_hashtag_reels_with_session()`; pastikan HTTP 401 tetap berstatus `unauthorized` pada hasil terstruktur, tidak dianggap `empty`, dan tidak memicu retry agresif.
- Tambahkan/pertahankan test untuk membedakan `unauthorized`, `rate_limited`, `challenge_required`, `source_unavailable`, dan `empty`.
- Setelah implementasi, jalankan seluruh Node/Python tests dan CI; baru setelah itu minta smoke test read-only terbatas dari Termux.
- Tidak ada publikasi Instagram nyata yang dilakukan.

## Klasifikasi error hashtag discovery — 18 Desember 2026

### Git dan perubahan
- Pengguna melakukan fast-forward Termux dari `c943ae1` ke `c61771d`; branch lokal dan remote sinkron sebelum implementasi.
- Tiga backup lokal tetap untracked dan tidak diubah:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- Perubahan kode: `python/nexora_instagram_auth/core.py`.
- Perubahan tes: `python/tests/test_instagram_hashtag_search.py`.
- Commit core: `02b1b25d330d9d63678a612cfcb2f6cd23915f04`.
- Commit test dan head branch saat pencatatan: `f14e59365db619ef38a7d29ff7d46a055e29152a`.

### Perilaku baru
- Discovery mengklasifikasikan kegagalan sebagai `unauthorized` (HTTP 401), `rate_limited` (HTTP 429/throttling), `challenge_required`, atau `source_unavailable`.
- Respons sukses tanpa kandidat tetap `empty`; tidak disamakan dengan exception provider.
- Setiap kegagalan provider menghentikan fallback/batch saat itu agar error tidak tertutupi oleh sumber berikutnya.
- HTTP 401 tidak lagi memicu fallback `private_mobile_clips`.
- Hasil group dan top-level memuat status terstruktur; flag `stoppedForAccessGuard` dipertahankan untuk unauthorized, rate-limit, dan challenge.
- Error output tetap terbatas pada exception class/status code/error type yang diizinkan; pesan mentah dan response body tidak diekspos.
- Tidak ada perubahan pada login, penyimpanan sesi, downloader, permission gate, watermark, antrean, atau worker publikasi.

### Tes dan status verifikasi
- Ditambahkan tes untuk HTTP 401/no mobile fallback, rate-limit, challenge, network/source failure, dan hasil sukses kosong.
- Semua tes memakai fake client/offline fixture; tidak menghubungi Instagram, tidak mengubah session, tidak mengunduh media, dan tidak mempublikasikan.
- GitHub Actions CI run #134, ID `50214040676`, pada head kode `f14e59365db619ef38a7d29ff7d46a055e29152a` selesai dengan conclusion `success`.
- Kelima job sukses: Python 3.11, 3.12, 3.13 serta Node.js 20 dan 22. Langkah compile, Python offline tests, dependency audit, syntax check, Node unit tests, offline auth diagnostics, dan `pip check` pada job terkait selesai sukses.
- Tes lokal Termux setelah perubahan ini belum dijalankan.
- Commit dokumentasi status CI: `0ded3f0d2b10a8a329700a6e5f2afb6b17dfc50a`; branch remote saat pencatatan berada pada commit ini.
- PR #3 tetap draft/terbuka dan tidak di-merge.

### Berikutnya
1. Pengguna fast-forward pull branch ini di Termux.
2. Jalankan Python unit tests, `npm test`, dan `npm run check`.
3. Jika tes lokal lulus, lakukan hanya smoke test discovery read-only terbatas. Jangan login ulang, ubah session, download, atau publish.



## Verifikasi Termux setelah klasifikasi error — 18 Desember 2026

### Git dan kondisi lokal
- Branch aktif: `feature/watermark-space-grotesk-circle`.
- HEAD lokal: `12088a1` — `docs(state): record successful hashtag error classification CI`.
- HEAD lokal sama dengan `origin/feature/watermark-space-grotesk-circle`; tidak ada perubahan pada file terlacak.
- Tiga backup lokal tetap untracked dan wajib dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`

### Pengujian lokal
- `npm test`: 147/147 lulus, 0 gagal, 0 skipped.
- `npm run check`: selesai sukses; pemeriksaan sintaks JavaScript tidak melaporkan error.
- Python unittest: 48 tes lulus.
- Total: 195 tes lokal lulus (147 Node.js + 48 Python).
- Tidak ada file terlacak yang berubah selama verifikasi.

### Smoke test discovery read-only
- Perintah `discover-recent-hashtag-reels` dijalankan untuk hashtag `#robotic`, limit 2, batas usia 30 hari.
- Sumber yang digunakan: `instagrapi_3.2.26_paginated_hashtag`.
- Provider `public_graphql_recent` mengembalikan `ClientUnauthorizedError`, HTTP 401.
- Hasil terstruktur: `status=unauthorized`, `stoppedForAccessGuard=true`, `rawCount=0`, `candidateCount=0`, `resultCount=0`.
- Tidak ada fallback mobile setelah HTTP 401; pengaman akses menghentikan discovery.
- `metadataCompleteCount=0`, `metadataPartialCount=0`.
- `publishingPerformed=false` dan `sessionPersisted=false`.
- Tidak ada login ulang, penggantian sesi, download media, atau publikasi Instagram.

### Interpretasi dan tindak lanjut
- HTTP 401 membuktikan jalur GraphQL yang diuji menolak request saat smoke test; bukan bukti hashtag tidak memiliki Reel.
- Jangan menyimpulkan shadowban, account restriction, IP ban, atau penyebab lain tanpa bukti independen.
- Tidak ada dasar untuk menghapus/mengganti sesi atau melakukan login ulang.
- Klasifikasi error dan penghentian fallback setelah unauthorized telah terverifikasi pada test offline serta smoke test Termux.
- Status: pengujian lokal selesai; live discovery masih terhambat otorisasi endpoint.
- Pekerjaan berikutnya: evaluasi jalur discovery alternatif yang didukung secara sah dan tetap menghormati pembatasan akses Instagram. Jangan melakukan retry agresif, rotasi proxy, atau bypass kontrol akses.
- PR #3 tetap draft/terbuka dan tidak di-merge.
- Ketiga file backup lokal tidak disentuh.
- Tidak ada publikasi Instagram nyata.


## Audit read-only alternatif Instagram discovery — 18 Desember 2026

### Kondisi Git saat audit
- Branch kerja: `feature/watermark-space-grotesk-circle`.
- Commit sebelum catatan audit: `d048d57` (sinkron lokal dan origin menurut output Termux pengguna).
- File terlacak bersih; tiga backup lokal pengguna tetap untracked dan tidak disentuh.
- Audit ini hanya membaca source NEXORA dan source/tag resmi `instagrapi 3.2.26`; tidak mengubah kode, config, session, atau data lokal.
- Tidak ada request live tambahan ke Instagram, download, maupun publikasi.

### Temuan implementasi NEXORA
- `discover_recent_hashtag_reels_with_session()` mencoba `hashtag_info()`, lalu `hashtag_medias_paginated_gql()` sebagai sumber GraphQL publik.
- Sumber kedua yang tersedia di code path adalah `hashtag_medias_paginated_v1(..., tab_key="clips")` melalui private/mobile API.
- Bila provider mengembalikan exception, fungsi menandai error dan menghentikan fallback/batch. Karena itu HTTP 401 tidak memicu request mobile tambahan pada smoke test terakhir.
- Ini perilaku fail-closed yang disengaja; jangan ubah menjadi fallback otomatis untuk unauthorized.
- Sumber yang telah dicoba sebelumnya: Reels SERP `fbsearch_reels_v2()` memberi respons sukses dengan module kosong; jalur hashtag legacy/mobile yang diuji sebelumnya juga memberi hasil kosong. Hasil kosong tersebut tidak membuktikan tidak ada Reel.

### Temuan source upstream instagrapi 3.2.26
- Tag source `3.2.26` memiliki `hashtag_medias_paginated_gql()` (public GraphQL) dan `hashtag_medias_paginated_v1()` (private/mobile; tab `top`, `recent`, `clips`). Keduanya sudah tersedia dalam library dan bukan endpoint baru.
- `fbsearch_reels_v2(query)` menggunakan private endpoint `fbsearch/reels_serp/`; endpoint ini telah diuji sebelumnya oleh NEXORA dan menghasilkan SERP kosong.
- **Alternatif yang belum diuji live:** `media_search(query, amount)` memakai private endpoint `fbsearch/top_serp/` (tab Top/blended), mengembalikan objek Media, dan mendukung cursor pagination dengan penghentian saat cursor berulang/tidak tersedia. Ini pencarian keyword/top, bukan pencarian hashtag recent yang setara; hasil perlu difilter ke video/Reel dan diperiksa relevansinya. Ini kandidat uji read-only paling masuk akal berikutnya dalam instagrapi.
- `search_hashtags(query)` hanya mencari entitas/ID hashtag; bukan mengambil media.
- `fbsearch_topsearch_flat(query)` menghasilkan entri blended seperti akun dan hashtag; bukan pengganti langsung feed media.
- Saved Reels tetap hanya sumber koleksi akun pengguna sendiri, bukan discovery publik lintas akun.

### Alternatif resmi Meta
- Meta Instagram Graph API menyediakan jalur hashtag search terkelola melalui Facebook Login/Instagram professional account dan fitur akses konten publik yang memerlukan peninjauan aplikasi. Ini bukan pengganti langsung untuk session CAA `instagrapi`.
- Panduan teknis terkini yang ditinjau menyebut batas 30 hashtag unik per akun dalam rolling 7 hari; endpoint recent media terbatas pada media publik dan bukan katalog lengkap Reels. Perlu verifikasi ulang terhadap dokumentasi Meta saat implementasi karena ketentuan dapat berubah.
- Meta Content Library API dapat mencari postingan publik berdasarkan teks dan memfilter video termasuk Reels, tetapi ditujukan untuk riset melalui Secure Research Environment; indeks pencarian tidak mencari tag/hashtag sebagai metadata. Tidak cocok sebagai backend operasional downloader NEXORA.

### Rekomendasi dan status
- Jangan mengganti atau mengulang GraphQL 401.
- Langkah eksperimen berikutnya: satu kali uji read-only terukur menggunakan `media_search("robotic", amount=3)` (keyword biasa, bukan hashtag), hanya bila pengguna setuju. Catat status endpoint, jumlah hasil, tipe media, dan metadata yang tersedia. Jangan download, watermark, enqueue, atau publish.
- Jika Top SERP juga kosong/ditolak, hentikan percobaan API private tambahan dan evaluasi integrasi resmi Meta Graph API sebagai opsi terpisah dengan prasyarat aplikasi dan izin yang jelas.
- Tidak ada perubahan runtime pada audit ini; semua 195 test lokal sebelumnya tetap merupakan hasil terakhir yang terverifikasi.
- PR #3 tetap draft/terbuka dan tidak di-merge.

## Klasifikasi respons HTTP 2xx dengan kegagalan schema SDK — 19 Desember 2026

### Temuan
- Pengujian read-only melalui session lokal menerima respons HTTP 200 berbentuk dictionary dengan key `clear_client_cache`, `has_more`, `list`, `page_token`, `rank_token`, dan `status`.
- `list` kosong, `page_token=null`, dan payload tidak memiliki `media_grid` yang diwajibkan validator `instagrapi 3.2.26`.
- Saat wrapper discovery menangkap `PrivateError` HTTP 200, klasifikasi lama mereduksinya menjadi `source_unavailable`. Status ini tidak membedakan kegagalan schema/format respons dari gangguan jaringan atau hasil kosong.

### Perubahan
- Menambahkan status `response_unexpected` untuk `PrivateError`, `ValidationError`, atau `SchemaError` yang terkait respons HTTP 2xx.
- Status tersebut tetap berbeda dari `empty`, `unauthorized`, `rate_limited`, `challenge_required`, dan `source_unavailable`.
- Tidak mengadaptasi `list` menjadi objek media karena pengujian live yang tersedia menghasilkan list kosong dan belum menyediakan contoh item yang valid.
- Tidak menambahkan retry, tidak mengubah endpoint, session, permission gate, downloader, watermark, queue, atau publisher.

### Tes dan verifikasi
- Menambahkan tes regresi offline untuk `PrivateError` HTTP 200; tes memastikan status `response_unexpected`, tidak mengaktifkan fallback mobile, dan tidak menyimpan session.
- Verifikasi CI dan Termux menunggu setelah commit.
- Tidak ada request Instagram tambahan, download, queue mutation, atau publikasi nyata selama revisi ini.

### Git dan backup
- Branch: `feature/watermark-space-grotesk-circle`.
- Tiga backup lokal pengguna tetap tidak disentuh.


## Audit lanjutan discovery dan evaluasi API resmi Meta — 19 Desember 2026

### Git dan verifikasi
- Branch: `feature/watermark-space-grotesk-circle`.
- HEAD yang diaudit: `286707ae69ec38fd45368b8d3d34a6274259d296` (`docs(state): record unexpected discovery response handling`).
- PR #3 tetap open, draft, dan belum di-merge.
- GitHub Actions CI run #140, ID `50483224713`, pada HEAD tersebut selesai dengan conclusion `success`.
- Pengguna mengonfirmasi bahwa pull Termux sudah cocok dengan HEAD dan pemeriksaan lokal berjalan baik; output rinci tes lokal tidak disalin ke catatan ini.
- Tiga backup lokal pengguna tetap harus dipertahankan dan tidak disentuh:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`

### Temuan discovery
- Percobaan read-only `media_search("robotic", amount=3)` yang tercatat menghasilkan HTTP 200 tetapi SDK mengembalikan `PrivateError`; diagnosis payload menunjukkan `list=[]`, `page_token=null`, dan tidak ada `media_grid` yang diharapkan validator SDK.
- Klasifikasi `response_unexpected` sudah ditambahkan dan diuji offline; hasil ini tidak boleh disebut sebagai hasil pencarian kosong atau gangguan jaringan.
- Jalur GraphQL hashtag sebelumnya menghasilkan HTTP 401; jalur tersebut tetap dihentikan oleh access guard.
- Tidak ada alasan teknis untuk mengulang private endpoint, menambah retry agresif, merotasi proxy, atau mengakali access controls.

### Evaluasi jalur resmi Meta
- Dokumentasi Meta/Postman menjelaskan Instagram API dengan Facebook Login untuk akun Instagram Professional (Business/Creator) yang terhubung ke Facebook Page; koleksi tersebut mencakup pencarian media ber-hashtag.
- Changelog Meta menjelaskan Instagram API dengan Instagram Login sebagai jalur terpisah dengan permission `instagram_business_*`; jangan menganggap jalur Instagram Login otomatis menyediakan hashtag search.
- Implementasi resmi memerlukan app Meta, user access token, Instagram Professional account yang memenuhi prasyarat, dan permission/akses fitur yang sesuai. Persyaratan App Review/Advanced Access dan ketersediaan fitur perlu diperiksa pada konfigurasi aplikasi Meta aktual sebelum implementasi.
- Belum ada adapter Graph API di branch ini. Belum ada perubahan kode, konfigurasi, session, queue, atau data pada audit tahap ini.
- Meta Content Library bukan pengganti backend operasional NEXORA; dokumentasinya menempatkan akses API dalam Secure Research Environment.

### Status dan langkah berikutnya
- Selesai: audit ulang GitHub/PR/CI; evaluasi dokumentasi resmi Meta; keputusan untuk tidak melanjutkan percobaan private endpoint.
- Tertunda: konfirmasi apakah akun Instagram target adalah Professional (Business/Creator) dan terhubung ke Facebook Page yang dapat diakses pemilik.
- Setelah prasyarat akun dikonfirmasi: rancang adapter opsional Meta Graph API terpisah dari session `instagrapi`, dengan token hanya di environment lokal/secret store, response schema validation, pagination, rate-limit handling, dan offline tests.
- Jangan memasukkan token, App Secret, atau kredensial ke GitHub. Jangan mengubah jalur autentikasi yang sudah ada.
- Tidak ada download media, queue mutation, atau publikasi Instagram nyata dalam tahap audit ini.


## Permission Gate toggle untuk debugging — 19 Desember 2026

### Perubahan implementasi
- Menambahkan permission.enabled dengan default true. Migrasi konfigurasi lama menambahkan default aktif tanpa menimpa nilai false eksplisit milik pengguna.
- Menambahkan perintah permission disable / permission enable serta alias off / on. permission status menampilkan status gate, jumlah record izin, dan lokasi audit.
- Mode bypass hanya melewati pemeriksaan persetujuan per Reel. Filter relevansi, validasi metadata/media, deduplikasi, dan validasi jalur tetap berjalan.
- Setiap perubahan mode dan setiap penggunaan bypass dicatat pada JSONL lokal melalui permission.auditFile. File permission registry dapat diarahkan melalui permission.storeFile agar test memakai fixture terisolasi.
- Pemeriksaan gate diterapkan pada discovery Autopilot, pipeline, download Reel langsung, penambahan antrean, persetujuan job, serta pemeriksaan ulang sebelum scheduled upload.
- Saat Gate OFF, Autopilot LIVE/queue-only dan download langsung yang akan mengunggah ditolak. Debugging dibatasi pada dry-run, pipeline yang menghasilkan pending_approval, atau download --no-upload.
- Job antrean yang disiapkan ketika bypass aktif tetap pending_approval. Job tidak dapat disetujui ketika Gate OFF; setelah Gate ON, izin sah per Reel tetap diwajibkan.
- Status gate dibaca ulang dari config sebelum operasi sensitif sehingga Autopilot yang sedang berjalan dapat mendeteksi toggle dari proses CLI lain.
- Upload file lokal manual tanpa URL sumber tidak dapat dikaitkan dengan record izin Reel; batas ini didokumentasikan.
- Backup pengguna tidak diubah atau dihapus.

### File perubahan
- src/cli.js
- src/instagram-permission.js
- src/instagram-candidate-gate.js
- config/config.example.json
- tests/instagram-permission.test.js
- tests/instagram-candidate-gate.test.js
- tests/instagram-queue-cli.integration.test.js
- tests/instagram-permission-toggle.integration.test.js
- README.md
- PROJECT_STATE.md

### Verifikasi
- Test lokal belum dijalankan pada sesi ini. GitHub Actions perlu menjadi verifikasi berikutnya setelah commit.
- Test integrasi menggunakan fixture lokal; tidak ada unduhan live, perubahan antrean produksi, atau publikasi Instagram sungguhan.


### Hasil verifikasi CI — 19 Desember 2026
- Perbaikan fixture relevansi: `e216a200f86301d20266d65a3a6be6764c18f723` menghapus keyword konfigurasi dari teks fixture kandidat irrelevant. Tidak mengubah perilaku produksi.
- GitHub Actions run #144: https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/50490731974
- Hasil keseluruhan: **success** untuk seluruh 5 job.
- Node.js 20 dan 22: masing-masing 150/150 unit tests lulus, syntax check lulus, dependency audit lulus (0 vulnerabilities), dan offline authentication diagnostics lulus.
- Python 3.11, 3.12, dan 3.13: masing-masing 49 unit tests lulus; compile module, instalasi dependency, dan `pip check` lulus.
- Pengujian Permission Gate toggle menggunakan config, permission registry, audit log, antrean, dan media fixture terisolasi. Tidak ada publikasi Instagram nyata.
- Status PR #3 tetap terbuka dan tidak di-merge.
- Status lokal pengguna pada awal pekerjaan: branch lokal HEAD `286707a`, tracking branch saat itu sama; tiga file backup untracked tetap harus dipertahankan. Branch GitHub terbaru saat catatan ini dibuat adalah `e216a200f86301d20266d65a3a6be6764c18f723`.
- Langkah pengguna berikutnya: fast-forward pull branch, jalankan `npm ci`, `npm test`, `npm run check`, lalu `node src/cli.js permission status`. Jangan jalankan `git clean` atau hapus file backup.

## Permission Gate owner bypass through Autopilot LIVE — 20 December 2026

This section supersedes the 19 December restriction that blocked Autopilot LIVE whenever Permission Gate was disabled.

### Updated behavior
- Permission Gate remains **enabled by default**.
- When the owner explicitly disables it, Autopilot LIVE and queue-only no longer stop at the Gate check.
- Candidate relevance, title/caption, date/age, media-type, deduplication, URL, file-path, session, watermark, scheduler, and upload validation remain active.
- The per-Reel permission-record check is bypassed and each bypass is written to the configured local JSONL audit log.
- Before live processing, existing `pending_approval` jobs are promoted to `queued` while Gate is disabled. The job records bypass metadata and the audit log records `autopilot_queue_confirmation`; there is no separate manual queue-confirmation step.
- The scheduled upload worker now uses the same permission assertion, so it records and accepts the owner bypass instead of moving the job back to `pending_approval`.
- Standalone `download <url> --upload` remains blocked when Gate is disabled; the bypass is applied to the owner-controlled Autopilot live workflow.
- Use Gate DISABLED only for media the account owner owns or already has permission to publish. The feature does not establish creator consent; it only bypasses the local permission registry.
- Dry-run remains non-publishing and continues to create `pending_approval` jobs.

### Files changed
- `src/cli.js`
- `tests/instagram-permission-toggle.integration.test.js`
- `README.md`

### Verification
- GitHub Actions run #50633567973: **success** on commit `30c3e4761bf502c2b617655102d28abb34f29a63`.
- Node.js 20 and 22: 150/150 tests passed for each; syntax check and offline authentication diagnostics passed.
- Python 3.11, 3.12, and 3.13: 49/49 tests passed for each; compile, dependency validation, and `pip check` passed.
- Permission integration test uses a future-dated fixture job and `--queue-only`; it verifies pending-to-queued release and audit entries without reaching the upload worker.
- No Instagram download, queue production mutation, or actual Instagram upload was performed.
- PR #3 remains open and draft: https://github.com/razzaqinspires/nexora-instagram-cli/pull/3.

### Next steps
1. Wait for the current Ocarliz PR CI to finish on its latest head.
2. Pull the NEXORA CLI feature branch and Ocarliz integration branch into the target host only after reviewing the local Git status and preserving backup files.
3. Verify that `config.local.js` points to the intended NEXORA checkout.
4. Start with `.nexoraig permission status`; then use `.nexoraig autopilot dry-run` for a non-publishing check.
5. Run `.nexoraig autopilot once` only when the Instagram session, account configuration, and media rights are ready. This command is live and can publish eligible due jobs.


## 2026-12-24 — Spectrum terminal logging and background visibility

### Implemented on `feature/spectrum-terminal-logging`
- Added `src/terminal-logger.js`: ANSI true-color 24-bit spectrum accents for tagged log lines, severity colors, NO_COLOR/FORCE_COLOR support, and terminal-control sequence sanitization.
- CLI run start/end now include run ID, sanitized command summary, PID, elapsed time, and exit code.
- Python child process logs now include spawn/action and exit/signal information; child output remains visible through inherited stdio.
- Ocarliz integration streams stdout/stderr lines with the same run ID and records spawn, timeout, completion, duration, exit code, and signal.
- Sensitive command values and credential-like output assignments are redacted before logging.
- Discovery, relevance, permission gate, queue, dry-run, and upload behavior are unchanged.

### Verification status
- Added `tests/terminal-logger.test.js` for plain mode, true-color mode, control-sequence sanitization, rainbow helper, and command redaction.
- CI has not yet completed for this branch. Do not treat implementation as verified until GitHub Actions passes.
- No live Instagram API request, download, or upload was executed for this logging work.


## 2026-12-24 — CI verification for spectrum logging

- Branch: `feature/spectrum-terminal-logging`.
- Latest implementation commit: `695e1898d9204712e8351bd6087b90300719f54d`.
- PR: #6 (draft, open), based on `feature/watermark-space-grotesk-circle`.
- CI run #51526061649: Node 20 and 22 syntax checks, unit tests, and offline authentication diagnostics passed; Python 3.11, 3.12, and 3.13 dependency install, compile, offline tests, and pip check passed.
- Overall CI remains failed only at `npm audit --audit-level=moderate`: existing dependency tree reports high-severity advisories for `htmlparser2@9.1.0` / `domutils`. This was not force-upgraded as part of a logging-only change because the available automatic remediation requires a major htmlparser2 upgrade and a separate compatibility review.
- No live Instagram API calls, downloads, or uploads were run.

## 2026-12-24 — Rekonsiliasi seluruh branch dan integrasi stabil ke branch kerja

### Hasil audit branch
- Branch kerja sebelum integrasi: `feature/watermark-space-grotesk-circle`, HEAD `0fa7863ea593430b9c2949502cc413d35d08ac22`.
- Lokal pengguna saat audit: HEAD sama dengan origin dan tidak ada tracked modification. Tiga file backup lokal berstatus untracked dan wajib dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- PR #1 (`v1.19.0-legacy-sdk-isolation`) sudah merged lebih awal ke main; tidak di-merge ulang.
- PR #2 (`feature/instagram-download-metadata`) dan branch `feature/watermark-typography-scheduled-upload` adalah leluhur dari branch kerja; perubahan mereka sudah ada di branch kerja dan tidak di-merge terpisah.
- PR #4 (`fix/autopilot-live-permission-bypass`) bercabang dari commit permission yang lebih tua. Implementasi branch kerja memiliki perbaikan dan regression tests lebih baru, termasuk live owner bypass, audit, future-slot fixture, dan koreksi timestamp. Branch #4 tidak digabung langsung agar tidak menimpa implementasi yang lebih baru.
- PR #5 (`feat/remote-control-api`) bercabang dari basis yang lebih tua dan divergen pada `src/cli.js` serta permission integration. Fitur remote API yang diperlukan dipindahkan secara terkontrol ke branch rebased #7; branch lama tidak digabung langsung.
- PR #6 menambahkan spectrum terminal logger dan process diagnostics. PR #7 membawa remote-control API yang diamankan dan sudah direkonsiliasi dengan codebase terbaru.
- Jangan menghapus branch lama atau file backup pengguna sebagai bagian dari integrasi ini.

### Dependency security remediation
- Audit CI pada `htmlparser2@9.1.0` menemukan dua advisory high severity pada pohon dependency `domutils`.
- Dependency dinaikkan ke `htmlparser2@12.0.0`, lockfile diselaraskan, dan syarat Node.js menjadi `>=20.19.0` mengikuti engine dependency.
- Patch diuji melalui CI Node.js 20 dan 22 serta Python 3.11, 3.12, dan 3.13. Tidak menggunakan `npm audit fix --force` secara membabi buta; versi dan lockfile diperbarui eksplisit.

### Integrasi spectrum logging — PR #6
- PR #6: https://github.com/razzaqinspires/nexora-instagram-cli/pull/6 — **merged**.
- CI run #51545709038: **success, 5/5 jobs**.
- Fitur: terminal ANSI true-color/spectrum, run ID, command summary yang disanitasi, masking nilai sensitif, lifecycle Python child-process, duration, exit code, dan opsi NO_COLOR/FORCE_COLOR.
- Merge commit branch kerja: `db537c14ecf1dded5e5e8aa7b88461ed901c5a5b`.

### Integrasi remote-control API — PR #7
- PR #7: https://github.com/razzaqinspires/nexora-instagram-cli/pull/7 — **merged** ke branch kerja.
- CI run #51545967388: **success, 5/5 jobs** pada tree gabungan; Node 20/22 dan Python 3.11/3.12/3.13.
- Merge commit branch kerja: `1373ab7a34a5b018ecd336792dd7af5300908a73`.
- Penambahan:
  - `src/remote-control-server.js` dan `tests/remote-control-server.test.js`.
  - `node src/cli.js remote-control-server` / `npm run remote-control:server`.
  - Listener hanya bind ke `127.0.0.1`; akses lintas perangkat harus melalui trusted HTTPS tunnel. Jangan expose port langsung ke internet atau bind ke `0.0.0.0`.
  - Bearer token minimal 32 byte, perbandingan token timing-safe, allowlist perintah statis tanpa shell bebas, batas body/output/job, rate limit, dan sanitasi output.
  - `.env.example` hanya menambah placeholder kosong `NEXORA_REMOTE_CONTROL_TOKEN` dan `NEXORA_REMOTE_CONTROL_PORT`; secret tidak dimasukkan ke Git.
  - Aksi `permission.disable` dan `autopilot.live-once` memiliki dampak operasional. Owner bypass bukan bukti persetujuan kreator; gunakan hanya pada media milik sendiri atau sudah berizin.
- CI menggunakan injected fixture runner; tidak memanggil Instagram, tidak mengunduh media, tidak mengubah antrean produksi, dan tidak mempublikasikan.

### Branch kerja setelah merge
- Branch: `feature/watermark-space-grotesk-circle`.
- HEAD: `1373ab7a34a5b018ecd336792dd7af5300908a73`.
- PR #3 tetap menjadi jalur integrasi branch kerja ke `main`; sebelum merge, CI harus lulus pada HEAD akhir setelah pembaruan dokumen.
- Catatan: bagian lama di atas yang menyebut audit `htmlparser2@9.1.0` belum diperbaiki adalah status historis per sebelum remediation. Status terkini adalah dependency sudah diperbarui ke 12.0.0 dan CI PR #6/#7 lulus.

### Langkah berikutnya sebelum main
1. Pastikan PR #3 CI selesai sukses pada HEAD terbaru branch kerja.
2. Review perubahan PR #3 terhadap main, pastikan tidak ada kredensial atau data lokal.
3. Merge PR #3 ke main dengan merge commit; jangan squash ulang rangkaian riwayat integrasi.
4. Verifikasi main HEAD, CI, package/lockfile, dan keberadaan remote-control server.
5. Pengguna fast-forward pull `main` pada Termux, lalu jalankan `npm ci`, `npm run check`, `npm test`, dan Python offline tests.
6. Lakukan hanya pemeriksaan status dan dry-run terkontrol. Jangan menjalankan Autopilot live atau publikasi Instagram sebagai tes.

### Perintah sinkronisasi pengguna setelah main benar-benar terverifikasi
```bash
cd ~/nexora-instagram-cli
git status -sb
git fetch origin
git switch main
git pull --ff-only origin main
npm ci
npm run check
npm test
python -m unittest discover -s python/tests -v
node src/cli.js permission status
```

Jangan jalankan `git clean`, jangan hapus backup, dan jangan melakukan live publish selama verifikasi.

### Security hardening tambahan — remote-control token isolation (24 Desember 2026)
- Saat startup, CLI membaca `NEXORA_REMOTE_CONTROL_TOKEN` dari environment/.env ke variabel runtime server, lalu menghapus key tersebut dari `process.env`.
- Server listener menerima token secara eksplisit melalui parameter. Perintah CLI turunan dan Python child process tidak mewarisi token API tersebut melalui environment.
- Helper `takeRemoteControlToken()` ditambahkan agar pengambilan/penghapusan token terisolasi dan diuji.
- Regression test: `tests/remote-control-server.test.js` memastikan token dikembalikan kepada caller dan key rahasia dihapus dari environment, sementara variabel environment lain tetap ada.
- Perubahan kode:
  - `c1a5cb5e2677f088c4678646c4979b42e30d2dd4` — capture token and remove it from inherited process environment.
  - `2fba4c2150d718f733fdd0d9e030d0cff17ebe2b` — helper `takeRemoteControlToken()`.
  - `cbddca7845ce3fc8119f811cd6c9fea510087dd6` — regression test.
  - `1bd17fe02e6f00d0614f08270ab3bc88afd71d5f` — wire tested helper into CLI.
- CI final untuk revisi ini harus lulus sebelum PR #3 digabung ke `main`.

## 2026-12-24 — Konsolidasi selesai di main

### Hasil merge dan status akhir
- PR #3 berhasil digabung ke `main` menggunakan merge commit:
  - Merge commit: `a1a5f06ce4dd70ff0e465e0409e62274ed264c4a`.
  - Head terverifikasi sebelum merge: `6986863f2dfbac2dc79cb08a2cdaf246f03abe4d`.
  - CI final PR #3 run #51546717541: **success, 5/5 jobs**.
- PR #6 spectrum terminal logging: merged ke branch kerja, CI #51545709038 success 5/5.
- PR #7 rebased remote-control API: merged ke branch kerja, CI #51545967388 success 5/5.
- PR #1 legacy SDK isolation sudah merged lebih dahulu.
- PR #2 metadata/download sudah tercakup pada consolidated main.
- PR #4 ditutup sebagai superseded oleh implementasi owner bypass yang lebih baru; branch sumber tetap dipertahankan.
- PR #5 ditutup sebagai superseded setelah fitur API-nya direkonsiliasi dan masuk melalui PR #7; branch sumber tetap dipertahankan.
- PR #3, #6, dan #7 berstatus merged. PR #4 dan #5 closed tanpa merge; branch lama tidak dihapus.
- Branch kerja feature berada satu merge commit di belakang main setelah integrasi. Lanjutkan pengembangan baru dari `main`, bukan dari snapshot feature lama, kecuali sedang memperbaiki branch historis.

### Ringkasan versi dan dependency
- Package version saat konsolidasi: `1.23.0`.
- Node.js minimum: `>=20.19.0`.
- `htmlparser2@12.0.0`; lockfile telah diperbarui ke dependency tree yang menghilangkan temuan high-severity `domutils` pada CI sebelumnya.
- Remote API command: `npm run remote-control:server`.
- Remote API hanya bind `127.0.0.1`; akses lintas perangkat wajib melalui trusted HTTPS tunnel. Token disimpan lokal di `.env`, tidak pernah di-commit, dan dihapus dari `process.env` setelah ditangkap untuk server agar tidak diwariskan ke proses CLI/Python turunannya.
- Permission Gate default tetap ENABLED. Owner bypass bersifat lokal, diaudit, dan tidak membuktikan creator consent.

### CI setelah merge
- PR CI final #51546717541 pada head `6986863f...`: **success 5/5**.
- GitHub Actions push run pada merge commit main `a1a5f06...`: run #51546887291 dimulai setelah merge; periksa hasil akhir sebelum menyatakan CI pasca-merge selesai.
- Seluruh rangkaian uji memakai fixture/offline flow. Tidak ada login ulang, Instagram live discovery, unduhan media, antrean produksi, atau publikasi Instagram nyata dalam konsolidasi.

### Kondisi perangkat lokal pengguna
- Terakhir dilaporkan lokal masih berada di `feature/watermark-space-grotesk-circle` pada HEAD `0fa7863ea593430b9c2949502cc413d35d08ac22`, tracking branch cocok dengan remote saat itu.
- Tiga backup untracked berikut harus dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- Jangan gunakan `git clean`, `git reset --hard`, atau hapus backup saat sinkronisasi.

### Langkah perangkat lokal berikutnya
Setelah pull `main`, verifikasi:
```bash
cd ~/nexora-instagram-cli

git status -sb
git fetch origin

if git show-ref --verify --quiet refs/heads/main; then
  git switch main
else
  git switch --track -c main origin/main
fi

git pull --ff-only origin main

node -v
npm ci
npm run check
npm test
python -m unittest discover -s python/tests -v
node src/cli.js permission status
```
- Pastikan Node.js `>=20.19.0`.
- Kirim hasil command di atas untuk mencatat smoke-test Termux.
- Jangan menjalankan `autopilot once`, `upload`, `download --upload`, atau remote API action `autopilot.live-once` selama verifikasi.
- Jangan menghapus backup pengguna.

## Verifikasi akhir pasca-merge — 24 Desember 2026

### Main dan CI final
- Main telah menerima consolidated PR #3 dengan merge commit `a1a5f06ce4dd70ff0e465e0409e62274ed264c4a`.
- Handoff dokumentasi di main diperbarui oleh commit `74489114ae2ae1370fa441809d241f3b01cd15f1`.
- CI pada merge commit main, run #51546887291: **success, 5/5 jobs**.
- CI pada pembaruan dokumentasi main, run #51547013154: **success, 5/5 jobs**.
- Kedua run mencakup Node.js 20, Node.js 22, Python 3.11, Python 3.12, dan Python 3.13.
- PR #3 merged; PR #6 dan #7 merged; PR #2 tercatat merged; PR #1 merged sebelumnya. PR #4 dan #5 closed sebagai superseded, tidak di-merge. Branch sumber tidak dihapus.
- Perbandingan branch menunjukkan branch feature konsolidasi tidak memiliki commit kode unik yang belum masuk main (main berada 2 commit di depannya setelah merge + pembaruan dokumentasi). Branch logging dan rebased remote-control juga seluruh commit-nya berada dalam sejarah main.
- Branch lama `feat/remote-control-api`, `fix/autopilot-live-permission-bypass`, dan `v1.19.0-legacy-sdk-isolation` masih menunjukkan ancestry yang divergen/berbeda karena fork sejarahnya; tidak digabung mentah-mentah. Perubahan remote API dan bypass yang dibutuhkan telah direkonsiliasi, sementara PR #1 sudah pernah digabung.
- Ini adalah baseline CI-stable pada GitHub. Verifikasi runtime Termux pengguna tetap belum dilakukan sampai pengguna menarik main dan mengirim hasil test lokal.

### Status tugas
- **Selesai:** audit branch, rekonsiliasi fitur, remediation dependency, spectrum logger, remote-control API, token isolation, PR konsolidasi ke main, dan CI pasca-merge.
- **Tertunda:** smoke test Termux di perangkat pengguna sesudah fast-forward pull main.
- **Tidak dilakukan:** Instagram login baru, live discovery, download media, mutasi queue produksi, atau publikasi Instagram nyata.
- **Backup lokal:** tiga file backup pada bagian sebelumnya tetap harus dipertahankan.
- Semua langkah pra-main pada bagian handoff sebelumnya telah selesai; untuk pekerjaan berikutnya mulai dari branch `main` dan gunakan prosedur sinkronisasi Termux di atas.

## 2026-12-24 — Verifikasi Termux main dan perbaikan test ANSI

### Hasil perangkat pengguna
- Pengguna berhasil berpindah dari `feature/watermark-space-grotesk-circle` ke `main` dan menjalankan `git pull --ff-only origin main`.
- HEAD hasil pull: `872832526c5d1de21c1423dd41dd7f2aeb746ca4`.
- Node.js Termux: `v22.23.4`.
- `npm ci`: sukses, 0 vulnerabilities.
- `npm run check`: sukses.
- `npm test`: 163 test, 160 pass, 3 fail.
- Python suite: 49/49 pass.
- `node src/cli.js permission status`: Permission Gate ENABLED, 0 permission records.
- Pengguna menjalankan `npm start`; menu interaktif muncul. Tidak ada live discovery, download, atau upload yang dilaporkan.
- Tiga file backup lokal tetap untracked dan harus dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`

### Diagnosis tiga kegagalan Node test
- `tests/instagram-autopilot-dry-run.integration.test.js`: assertion mencari `PUBLISH HOLD`, tetapi tag diberi escape ANSI per karakter.
- `tests/instagram-permission-toggle.integration.test.js`: assertion mencari `PERMISSION BYPASS`, tetapi tag diberi escape ANSI per karakter. Job manual `queue add` yang berstatus `pending_approval` adalah perilaku yang diharapkan; Autopilot LIVE memiliki jalur bypass/audit terpisah untuk melepaskannya.
- `tests/instagram-queue-cli.integration.test.js`: assertion mencari `[REJECTED]`, tetapi tag diberi escape ANSI per karakter.
- Tidak ada bukti kegagalan pada worker upload atau kerusakan transisi queue dari tiga assertion tersebut; proses CLI mengembalikan exit code 0 pada output yang dilaporkan.
- Penyebab: lingkungan terminal menyediakan color override, lalu child CLI process mewarisi environment tersebut; `formatTerminalLine()` membuat karakter label berwarna individual sehingga regex plain-text pada integration test tidak cocok.

### Perbaikan test-only
- Branch: `fix/ansi-safe-cli-integration-tests`.
- Perubahan: menambahkan `NO_COLOR=1` hanya pada environment child CLI yang dipakai tiga integration test di atas. Production terminal logger tetap mempertahankan 24-bit spectrum; `terminal-logger.test.js` tetap menguji true-color rendering.
- Tidak ada perubahan runtime CLI, permission behavior, queue transition, scheduler, atau upload worker.
- PR #8: https://github.com/razzaqinspires/nexora-instagram-cli/pull/8 — **merged**.
- Merge commit main: `4b42534a192db67ac5af88e0b55e9907a9ac6dc7`.
- CI PR #8 run #51550587296: **success, 5/5 jobs**:
  - Node.js 20 dan 22: syntax check, unit tests, offline auth diagnostics, dependency audit lulus.
  - Python 3.11, 3.12, dan 3.13: dependency install, compile, offline unit tests, environment validation lulus.
- Tidak ada Instagram request, download, mutasi production queue, atau publikasi nyata dalam pengujian.

### Kondisi akhir dan langkah perangkat
- Main setelah merge PR #8: `4b42534a192db67ac5af88e0b55e9907a9ac6dc7`.
- Pengguna perlu menarik pembaruan test-only ini:
```bash
cd ~/nexora-instagram-cli
git status -sb
git fetch origin
git switch main
git pull --ff-only origin main
npm test
git status -sb
```
- Hasil lokal 163/163 belum dilaporkan ulang setelah patch; CI PR #8 sudah sukses 5/5.
- Jangan hapus tiga file backup. Jangan menjalankan live upload sebagai bagian dari verifikasi.



## 2026-12-24 — Interactive CLI Control Center

### Implementasi
- PR #9: https://github.com/razzaqinspires/nexora-instagram-cli/pull/9 — **merged** ke `main`.
- Branch pengembangan: `feature/complete-interactive-menu`.
- Base sebelum perubahan: `bb0f9e84fac9dd57bafaea274258504fa906ecd5`.
- Merge commit ke main: `a0056bf8a5583b1d7de432522fdc451f98937a82`.
- Menu datar 10 fungsi diganti menjadi Control Center dengan kategori dan submenu:
  1. Discovery & Search.
  2. Media Operations.
  3. Account & Session.
  4. Publishing Queue.
  5. Autopilot & Scheduler.
  6. Permission Gate.
  7. Configuration.
  8. Diagnostics & Health.
  9. Remote Control API.
  10. Command Reference.
- Navigasi submenu menggunakan satu sesi input; opsi 0 kembali ke menu utama.
- Queue command dipusatkan di `handleQueueCommand()` agar menu interaktif dan CLI memakai jalur approve/reject/add yang sama.
- Download dari menu secara default hanya menyimpan media lokal. Pipeline Reel menyiapkan video dan job `pending_approval`.
- Aksi yang dapat memublikasikan media, menjalankan Autopilot LIVE, menjadwalkan publikasi, mematikan Permission Gate, mengubah session, mencatat attestasi izin, atau memulai Remote Control API memerlukan frasa konfirmasi eksplisit.
- Remote Control tetap hanya bind ke `127.0.0.1`; token tetap berasal dari konfigurasi rahasia lokal dan tidak ditampilkan.

### File perubahan
- `src/cli.js`
- `tests/interactive-menu.integration.test.js`

### Verifikasi
- CI PR #9 run #51552255212: **success, 5/5 jobs**.
- Node.js 20 dan 22: syntax check, **166/166 Node tests**, offline auth diagnostics, dan dependency audit lulus.
- Python 3.11, 3.12, dan 3.13: dependency install, compile, offline unit tests, dan pip check lulus.
- Test integrasi baru memeriksa seluruh kategori menu, navigasi submenu, serta pembatalan Autopilot LIVE ketika frasa `PUBLISH` tidak diberikan.
- Tidak ada login Instagram, live discovery, media download, mutasi antrean produksi, atau publikasi Instagram nyata saat pekerjaan ini diuji.

### Status perangkat pengguna
- Main lokal pengguna terakhir yang dilaporkan: `bb0f9e84fac9dd57bafaea274258504fa906ecd5`, sebelum merge PR #9.
- Pengguna perlu fast-forward pull main terbaru dan menjalankan `npm test` serta `npm start` untuk smoke test menu interaktif.
- Tiga file backup untracked berikut wajib dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- Jangan gunakan `git clean`, `git reset --hard`, atau menghapus backup.
- Publikasi Instagram nyata belum diuji dan tidak termasuk smoke test berikutnya.

## 2026-12-24 — Perbaikan Saved Reels queue attribution

### Diagnosis dari log perangkat
- Autopilot menemukan tiga Reel dari Saved Reels; satu kandidat memiliki izin tercatat dan dua kandidat lain tetap diblokir Permission Gate.
- Kandidat berizin berhasil diunduh melalui sesi Python instagrapi CAA dan selesai diberi watermark.
- Pembuatan antrean gagal dengan `Antrean pekerjaan #1 memiliki hashtag yang tidak valid.`
- Penyebab: jalur Saved Reels menyimpan label tampilan `Saved Reels` ke properti `candidate.hashtag`, sedangkan validator antrean hanya menerima hashtag valid seperti `#robotic`. Label sumber harus berada di properti `source`.
- Jumlah hashtag caption sumber yang diekstrak adalah 0; ini bukan penyebab langsung error. Error disebabkan nilai sentinel `Saved Reels` pada field hashtag.
- Tidak ada upload yang terjadi; file sumber dan hasil watermark dipertahankan setelah kegagalan antrean.

### Perubahan yang sudah digabung
- PR #10: https://github.com/razzaqinspires/nexora-instagram-cli/pull/10 — merged ke `main`.
- Branch perbaikan: `fix/saved-reels-queue-attribution`.
- Base commit: `8ece5942a99b06e4b0be5d14d0d7a`.
- Merge commit: `3956b04dacdaec9d44dee532c03d497bdb06bd07`.
- `source: saved_reels` digunakan untuk label sumber; string `Saved Reels` tidak lagi ditulis ke field hashtag.
- Hashtag valid tetap dipertahankan bila kandidat yang sama juga ditemukan melalui pencarian hashtag.
- Fungsi atribusi antrean menormalkan nilai sentinel lama dan logger menampilkan `Saved Reels` dari source apabila hashtag tidak tersedia.
- Validator antrean tetap fail-closed; validasi tidak dilonggarkan.

### File perubahan
- `src/cli.js`
- `src/instagram-scheduler.js`
- `tests/instagram-scheduler.test.js`

### Verifikasi
- CI PR #10 run #51569014621: success, 5/5 jobs.
- Node.js 20 dan 22: syntax check, unit tests, offline auth diagnostics, dan dependency audit lulus.
- Python 3.11, 3.12, dan 3.13: dependency install, compile, offline unit tests, dan pip check lulus.
- Tiga regression tests mencakup label Saved Reels tanpa hashtag, kandidat Saved Reels yang tetap memiliki hashtag asli, dan label sumber tanpa hashtag.
- Kode pada `main` setelah merge diperiksa ulang dan berisi fix serta regression tests.
- Tidak ada login, download, atau publikasi Instagram live yang dijalankan oleh CI.

### Langkah pengguna berikutnya
1. Di Termux, periksa `git status -sb` dan pastikan tidak ada perubahan lokal yang perlu disimpan.
2. Fast-forward pull `origin main`, lalu jalankan `npm ci`, `npm test`, dan `npm run check`.
3. Jalur autentikasi utama proyek adalah Python CAA; verifikasi dengan `node src/cli.js auth verify --provider python`. Error provider Node hanya menyatakan file session legacy Node tidak tersedia.
4. Untuk smoke test aman, gunakan `npm run autopilot:dry-run:once` terlebih dahulu. Mode ini tetap dapat mengunduh dan memproses media yang sudah diizinkan, tetapi tidak mengunggah.
5. Jangan menjalankan LIVE sampai referensi izin benar-benar mencakup download, edit, watermark, dan repost; perintah approve hanya mencatat attestasi, tidak memverifikasi bukti secara independen.
6. Jangan menghapus file backup, file unduhan, atau hasil watermark yang masih diperlukan untuk pemeriksaan.


## 24 Desember 2026 — Persistent Interactive Menu dan Panduan Kontekstual

### Status perubahan
- Status: implementasi dikirim ke branch feature dan menunggu verifikasi CI.
- Repository: `razzaqinspires/nexora-instagram-cli`.
- Base branch: `main`.
- Base commit: `d38409bb19a5f29f104ef2ea3f49a6ee01ef64d3`.
- Branch implementasi: `feature/persistent-menu-command-guides`.
- Repository lokal Termux tidak tersedia dalam sesi pengerjaan ini; status working tree lokal pengguna belum dapat diperiksa. Perubahan dilakukan pada branch terpisah di GitHub dan tidak mengubah file lokal perangkat pengguna.

### Perubahan
- Mempertahankan 10 kategori utama Control Center beserta gaya/tampilan menu yang ada.
- Setelah aksi satu-kali selesai atau gagal, proses interaktif menampilkan kembali Control Center, bukan keluar dari menu.
- Setiap prompt submenu mendukung `?` untuk membuka panduan kategori tanpa meninggalkan submenu.
- Prompt utama juga mendukung `?` untuk membuka Command Reference/panduan alur lengkap.
- Menambahkan panduan untuk Discovery, Media Operations, Account & Session, Publishing Queue, Autopilot & Scheduler, Permission Gate, Configuration, Diagnostics, dan Remote Control API.
- Autopilot submenu sekarang membedakan:
  - queue-only LIVE satu siklus (`--queue-only --once`);
  - queue-only LIVE berkelanjutan (`--queue-only`);
  - Autopilot LIVE satu siklus (`--once`);
  - Autopilot LIVE berkelanjutan.
- Semua opsi LIVE di submenu tetap meminta konfirmasi eksplisit `PUBLISH`.
- README menjelaskan worker lokal, perbedaan one-shot dan continuous, queue-only, tahapan satu iterasi, dan arti status antrean.

### File berubah
- `src/cli.js`
- `tests/interactive-menu.integration.test.js`
- `README.md`
- `PROJECT_STATE.md`

### Pengujian dan batas
- Ditambahkan integration test yang menjalankan queue-only LIVE satu siklus menggunakan fixture antrean kosong; test memeriksa panduan `?`, selesai satu siklus, kembali ke Control Center, serta tidak ada event posting.
- Tes belum dijalankan di perangkat Termux pengguna.
- CI GitHub belum diverifikasi pada saat catatan ini dibuat.
- Tidak ada test yang menjalankan upload Instagram nyata. Tidak ada kredensial, `.env`, file session, atau data antrean pengguna yang diubah.
- Worker tetap lokal: proses harus aktif pada perangkat ketika jadwal tiba.
- Untuk antrean yang dibuat ketika Permission Gate DISABLED, worker tetap menjalankan pemeriksaan `scheduled_upload`. Jika Gate sudah ENABLED dan tidak ada izin valid untuk URL sumber, job akan ditahan ke `PENDING_APPROVAL`; Gate tidak boleh dianggap memberi izin publikasi.

### Perintah setelah perubahan digabung/pull
```bash
cd ~/nexora-instagram-cli
git status --short
git fetch origin
git pull --ff-only origin main
npm ci
npm test
npm run check
npm start
```

### Berikutnya
1. Menunggu pemeriksaan CI pada branch `feature/persistent-menu-command-guides`.
2. Tinjau dan gabungkan pull request setelah CI lulus.
3. Pengguna melakukan fast-forward pull di Termux, lalu menguji navigasi `?`, menu kembali sesudah one-shot, dan queue-only LIVE tanpa job due terlebih dahulu.
4. Jangan menjalankan publikasi LIVE dengan media pihak ketiga tanpa izin publikasi eksplisit.


### Verifikasi lanjutan dan klarifikasi kebijakan Saved Reels
- GitHub Actions run #187 (51579631412) pada commit implementasi `ac13d8ed2d56827c80a9a94b8dbdff5372bd2a73` selesai sukses.
- Node.js 20: 170/170 test lulus, 0 gagal; syntax check, offline auth diagnostics, dan dependency audit sukses.
- Node.js 22: 170/170 test lulus, 0 gagal; syntax check, offline auth diagnostics, dan dependency audit sukses.
- Python 3.11, 3.12, dan 3.13: dependency install, compile, offline unit test, serta `pip check` sukses.
- Integration test baru `Autopilot queue-only once shows its guide and returns to the same Control Center session` lulus pada Node 20 dan 22; fixture antrean kosong, dan assertion memastikan tidak ada `[POSTING]` maupun `[PUBLISHED]`.
- Sesudah run #187, dua perubahan dokumentasi kecil dilakukan: deskripsi menu Autopilot dan README diselaraskan dengan implementasi Saved Reels. Commit dokumentasi terbaru `1b0283eb9dfa1ed79b4d0345e1d984bce9c9d9f0` belum memiliki hasil CI yang terlihat pada saat catatan ini ditulis.
- Verifikasi CI adalah uji otomatis berbasis fixture; tidak membuktikan login atau publikasi live Instagram.
- Klarifikasi perilaku aktual: sumber Saved Reels memakai jalur khusus yang melewati filter relevansi dan batas usia; metadata, deduplikasi, dan pemeriksaan izin per-Reel tetap terpisah. Worker juga mengulang pemeriksaan izin saat job jatuh tempo.


## 25 Desember 2026 — Persistent Control Center merged

### Status
- PR #11 merged into `main`: https://github.com/razzaqinspires/nexora-instagram-cli/pull/11
- Merge commit: `7c0fabe667f3a4d2c6889c2d54a4add2a3c46de7`.
- Feature branch: `feature/persistent-menu-command-guides`.
- CI run #190 (`51579983957`) on the latest PR head completed successfully.
- Node.js 20: 170/170 tests passed; Node.js 22: 170/170 tests passed.
- Python 3.11, 3.12, and 3.13 jobs all passed dependency installation, compile, offline tests, and environment validation.
- No Instagram upload or publishing was run.

### Merged changes
- Interactive Control Center returns after one-shot menu actions and retains the same running CLI session.
- Main menu and each submenu accept `?` to show their contextual guide.
- Autopilot menu distinguishes dry-run, queue-only LIVE once/continuous, and full Autopilot LIVE once/continuous.
- README and command guides describe worker behavior, queue states, and the processing pipeline.
- Saved Reels policy is documented separately from hashtag relevance/age filtering.

### Next local verification
- User should inspect local branch and working tree before switching or pulling.
- Fast-forward `main` only if the local working tree is clean and no uncommitted work needs preservation.
- Run `npm ci`, `npm run check`, and `npm test`, then `npm start` to smoke-test menu return and `?` help.
- Do not test LIVE publishing merely to verify menu navigation.


## 25 Desember 2026 — Saved Reels Event Watcher

### Status
- Status implementasi: **merged ke `main`** melalui PR #12 pada squash merge commit `6c925764a2f5df36e32d5d2dd553bd1d45ae7e09`.
- Repository: `razzaqinspires/nexora-instagram-cli`.
- Base sebelum implementasi: `main` pada `fde2dae0051428bcf3ae89bd50b8748c14b445a4`; merge commit terbaru: `6c925764a2f5df36e32d5d2dd553bd1d45ae7e09`.
- Branch: `feature/saved-reels-event-watcher`.
- Branch lokal Termux pada output terakhir pengguna masih `main` di `d38409b`; proses sinkronisasi sebelumnya berhenti sebelum fetch/pull karena ada tiga backup untracked. Jangan menghapus atau menimpa ketiga backup tersebut.

### Perubahan
- Menambahkan `src/instagram-saved-reels-watcher.js` sebagai komponen state/diff watcher yang terpisah dan dapat diuji offline.
- Autopilot LIVE berkelanjutan memeriksa koleksi Saved Reels secara terpisah dari discovery hashtag.
- Interval default watcher: 60 detik; konfigurasi menerima 30–900 detik.
- Snapshot pertama menjadi baseline agar item yang sudah tersimpan sebelum watcher mulai tidak dianggap sebagai notifikasi baru.
- Reel baru diproses memakai pipeline Saved Reels yang sama: validasi metadata, deduplikasi, Permission Gate, download, caption, watermark, dan queue.
- Maksimal `discovery.maxPerRun` Reel baru diproses per polling; sisanya tetap terdeteksi pada polling selanjutnya.
- State deduplikasi disimpan ke `data/saved-reels-watch.json`, termasuk username akun dan URL yang sudah ditangani. Folder `data/` diabaikan Git.
- Watcher hanya aktif di Autopilot LIVE berkelanjutan. Tidak aktif pada `--once`, `--dry-run`, atau `--queue-only`.
- Rate limit/challenge/checkpoint menghasilkan cooldown minimal 15 menit; error biasa menunggu interval configured berikutnya.
- Discovery hashtag tetap mengikuti `scheduler.scanIntervalMinutes`; pemeriksaan upload queue tetap memakai poll interval yang sudah ada.
- Permission Gate tidak diubah. Menyimpan Reel tidak membuktikan izin download/repost; worker tetap memeriksa izin ketika job jatuh tempo.

### Batas integrasi
- Fitur ini memakai polling koleksi melalui sesi Python `instagrapi`, bukan push webhook. Dokumentasi Instagram webhooks Meta yang diperiksa tidak menyediakan event untuk perubahan Saved Reels.
- Perkiraan latensi deteksi normal default sekitar 0–60 detik ditambah waktu respons Instagram dan proses yang sedang berjalan; bukan real-time push.
- Initial baseline menghindari notifikasi untuk item lama; discovery rutin pada startup tetap dapat memproses item lama sesuai pipeline sebelumnya.
- Belum dilakukan request live Instagram, download media, atau publikasi nyata.

### File berubah
- `src/instagram-saved-reels-watcher.js`
- `src/cli.js`
- `tests/instagram-saved-reels-watcher.test.js`
- `config/config.example.json`
- `package.json`
- `README.md`
- `PROJECT_STATE.md`

### Pengujian
- Ditambahkan unit tests untuk baseline, deteksi item baru, deduplikasi, deferred items, pergantian akun, validasi state, kegagalan pemrosesan, dan cooldown rate-limit/challenge.
- CI PR run #195 (`51691194542`) sukses 5/5 job pada head akhir PR: Node.js 20/22 masing-masing 178/178 test lulus, `npm run check`, offline auth diagnostics, dan dependency audit sukses; Python 3.11/3.12/3.13 masing-masing 49/49 test lulus, compile serta `pip check` sukses.
- PR #12 merged sebagai squash commit `6c925764a2f5df36e32d5d2dd553bd1d45ae7e09`. CI pasca-merge run #196 (`51691302231`) juga sukses 5/5 job pada commit tersebut: Node.js 20/22 masing-masing 178/178 test lulus; Python 3.11/3.12/3.13 masing-masing 49/49 test lulus.
- Tidak ada request Instagram live, unduhan media, atau publikasi Instagram nyata pada pengujian CI.
- Tidak ada kredensial, session, `.env`, antrean produksi, atau file media pengguna yang diubah.

### Berikutnya
1. Implementasi dan CI GitHub selesai; PR #12 telah merged ke `main`.
2. Watcher hanya dipanggil pada mode Autopilot LIVE berkelanjutan; tidak aktif pada `once`, `dry-run`, atau `queue-only`.
3. **Tertunda:** fast-forward pull dan verifikasi runtime di Termux. Tiga file backup lokal yang dilaporkan pengguna harus dipertahankan; jangan gunakan `git clean` atau `git reset --hard`.
4. **Belum dilakukan:** live Saved Reels polling pada akun pengguna. Tidak ada posting Instagram nyata yang digunakan untuk pengujian.


## 25 Desember 2026 — Instagram Session Manager + Mutex

### Status
- Status: **implementasi dan CI selesai; PR #13 terbuka untuk review, belum di-merge ke `main`**.
- Repository: `razzaqinspires/nexora-instagram-cli`.
- Base branch: `main`.
- Base commit: `4e59b071dcdcdd7b0556a210e14d418b15e9d541`.
- Branch kerja: `feature/instagram-session-manager-mutex`.
- Commit branch terakhir sebelum pembaruan state ini: `46598bbb7a97f699de606239c777aafbcda98161` (`docs(session): explain Python worker lock ownership`).
- Tidak ada perubahan langsung pada `main`; status working tree lokal Termux tidak dapat diperiksa dari sesi ini.

### Temuan audit
- Operasi Python CAA utama sudah melalui `runPythonInstagram()`, tetapi pemanggilan dari `runPythonAuth()` di `src/cli.js` men-spawn Python secara terpisah dan sebelumnya tidak memakai pengunci yang sama.
- Adapter legacy Node.js di `src/instagram-session.js` juga melakukan request sesi tanpa koordinasi lintas proses.
- Hanya mengunci discovery watcher tidak cukup karena operasi Python dari command lain atau proses CLI kedua dapat memakai sesi ketika request lain masih berjalan.

### Implementasi pada branch
- Menambahkan `src/instagram-session-lock.js` dengan:
  - antrean FIFO in-process;
  - lock lintas proses memakai atomic directory creation di `data/.instagram-session-lock/`;
  - metadata pemilik minimum (PID Node induk, PID worker Python bila aktif, token acak, label operasi yang disanitasi, dan waktu mulai);
  - timeout tunggu dan log identitas proses yang sedang memegang lock;
  - pemeriksaan PID induk dan worker: lock tidak direbut selama salah satunya masih hidup; fallback usia 60 detik untuk metadata belum terbentuk/tidak terbaca;
  - pelepasan lock berdasarkan token agar proses lain tidak menghapus lock yang bukan miliknya.
- `runPythonInstagram()` kini membungkus seluruh siklus spawn, request, parsing hasil, dan terminasi child process dengan lock bersama serta mendaftarkan PID child sampai proses selesai.
- Perintah auth Python di CLI kini memakai lock bersama yang sama, mencatat PID child, dan menunggu child benar-benar berhenti sebelum melepas lock.
- Jalur Node legacy membungkus probe, restore/currentUser, login/2FA, import/currentUser, dan logout dengan lock bersama.
- Timeout provider Python diperbaiki agar parent menahan lock sampai child benar-benar berhenti: SIGTERM lebih dahulu, kemudian SIGKILL setelah grace period 5 detik jika child tidak berhenti. Jika metadata PID child gagal diperbarui, child dihentikan dan kegagalan dilaporkan.
- `npm run check` kini memasukkan `src/instagram-session-lock.js`.
- README menjelaskan cakupan lock dan batas koordinasinya.
- Permission Gate, scheduler, format session Python/Node, dan alur persetujuan konten tidak diubah. Watermark dan pemrosesan file lokal tidak ditahan oleh lock Instagram.

### File berubah
- `src/instagram-session-lock.js` (baru)
- `tests/instagram-session-lock.test.js` (baru)
- `src/python-instagram-provider.js`
- `src/instagram-session.js`
- `src/cli.js`
- `tests/python-instagram-provider.test.js`
- `package.json`
- `README.md`
- `PROJECT_STATE.md`

### Verifikasi dan batas
- Tes lock mencakup antrean FIFO, dua proses terpisah, pemulihan lock dari PID mati, timeout tanpa menghapus lock milik proses hidup, pelepasan lock setelah callback gagal, dan parent mati sementara worker terdaftar masih hidup. Seluruh tes CI Node.js lulus.
- Regression test adapter Python memastikan dua operasi yang berbagi session berjalan serial.
- GitHub Actions run #207 (`51695348369`) pada code head `80493c8613281b0c7e29da75303e43a596e61357` lulus 5/5 job. Node.js 20 dan 22 masing-masing **185/185 test** lulus; syntax check, offline auth diagnostics, dan `npm audit` sukses dengan 0 vulnerability. Python 3.11, 3.12, dan 3.13 masing-masing **49/49 test**, compile, serta `pip check` sukses. Run #208 (`51695426737`) setelah pembaruan README juga lulus.
- Belum ada uji sesi Instagram live, download, atau publikasi. Tidak ada publikasi Instagram sungguhan dilakukan.
- Lock ini mengoordinasikan proses NEXORA yang menggunakan direktori proyek yang sama. Ia tidak mengunci proses eksternal yang mengakses file session secara langsung atau checkout terpisah dengan `data/` berbeda.
- Tes crash-recovery membuktikan lock tetap tertahan saat parent Node mati tetapi worker child masih hidup, lalu pulih setelah worker berhenti. Pengujian ini tetap menggunakan proses lokal offline.

### Pekerjaan berikutnya
1. PR #13 (`https://github.com/razzaqinspires/nexora-instagram-cli/pull/13`) terbuka dan belum di-merge; review/merge tetap memerlukan keputusan pemilik repository.
2. Setelah PR di-merge, pengguna dapat fast-forward pull di Termux setelah memeriksa `git status`; pertahankan tiga file backup lokal yang disebut pada catatan Saved Reels.
4. **Tertunda:** pengguna melakukan fast-forward pull di Termux setelah memeriksa branch, commit, dan `git status`; tiga file backup lokal yang disebut pada catatan Saved Reels harus tetap dipertahankan.
5. **Belum dilakukan:** verifikasi runtime pada perangkat. Tidak ada login, download, atau publikasi live yang diperlukan untuk uji integrasi lock.

## 25 Desember 2026 — Isolasi lock pada test Control Center

### Diagnosis
- Test lokal `Autopilot queue-only once shows its guide and returns to the same Control Center session` memakai fixture konfigurasi terisolasi untuk queue dan Permission Gate, tetapi belum mengganti `scheduler.lockFile`.
- Akibatnya test membaca `data/autopilot.lock` milik runtime proyek. Pada perangkat pengguna, lock tersebut menunjuk PID 25494 sehingga test berhenti sebelum siklus queue-only berjalan.
- Pemeriksaan interaktif bertahap membuktikan menu, panduan, pilihan queue-only, dan konfirmasi PUBLISH berjalan. Tidak ada upload yang dijalankan karena Autopilot ditolak oleh lock yang sudah ada.

### Perbaikan
- Fixture pada `tests/interactive-menu.integration.test.js` kini menggunakan lock file unik berbasis UUID dan membersihkannya pada teardown.
- Lock runtime pengguna `data/autopilot.lock` tidak dihapus, tidak diubah, dan tidak disentuh oleh test fixture.
- Commit: `b785c3ad9e9ea86e1b1ebcf19e222ea31b4eb711`.

### Verifikasi
- Perubahan test telah dikirim ke branch `feature/instagram-session-manager-mutex` dan masuk ke PR #13.
- **Tertunda:** CI setelah perubahan fixture dan pengujian lokal ulang pada perangkat pengguna.
- Tidak ada Instagram login, download, atau publikasi nyata yang dijalankan.


## 25 Desember 2026 — Session Manager + Mutex merged ke main

### Status
- PR #13: https://github.com/razzaqinspires/nexora-instagram-cli/pull/13 — **merged** ke branch default `main`.
- Metode merge: squash.
- Squash merge commit: `681dbf2a2796e39b396cdf3ba92d7a5a2a5223b6`.
- Head PR yang digabung: `214b8eceebf03b9ec1fdc17893da527a0be21b0f`.
- Base branch: `main`; sebelum merge, compare menunjukkan branch fitur ahead 22 commit dan behind 0.
- File perubahan: `PROJECT_STATE.md`, `README.md`, `package.json`, `src/cli.js`, `src/instagram-session-lock.js`, `src/instagram-session.js`, `src/python-instagram-provider.js`, `tests/instagram-session-lock.test.js`, `tests/interactive-menu.integration.test.js`, dan `tests/python-instagram-provider.test.js`.

### Verifikasi
- CI pada head PR terbaru berhasil 5/5 job: Node.js 20, Node.js 22, Python 3.11, Python 3.12, dan Python 3.13.
- Node.js 20 dan 22 masing-masing lulus 185/185 test; Python 3.11, 3.12, dan 3.13 masing-masing lulus 49/49 test. Syntax check, offline auth diagnostics, dependency audit (0 vulnerability), compile, dan `pip check` juga sukses sesuai job.
- Pengguna menjalankan verifikasi lokal di Termux: `npm ci` sukses dengan 0 vulnerabilities, integration test terfokus 4/4 lulus, `npm run check` sukses, dan full suite 185/185 lulus.
- Tidak ada Instagram login live, download, atau publikasi nyata selama CI/test.

### Batas dan pekerjaan berikutnya
- **Selesai:** PR #13 merged ke `main`; Session Manager + Mutex tersedia pada branch default.
- **Tertunda:** verifikasi runtime pada perangkat Termux tetap dilakukan saat siklus Autopilot berjalan. Jangan menghentikan PID 25494 atau menghapus `data/autopilot.lock` tanpa izin pemilik.
- **Tertunda:** verifikasi runtime Saved Reels watcher dan integrasi sesi dengan aktivitas Autopilot yang sudah berjalan.
- **Permintaan fitur berikutnya:** tampilkan daftar job/slot jadwal yang sudah siap di-upload, lalu sediakan aksi manual untuk memilih satu job dan memajukan waktu eksekusinya menjadi sekarang. Aksi ini hanya melewati waktu tunggu jadwal; tidak boleh melewati Permission Gate, validasi media, deduplikasi, pemeriksaan akun/sesi, atau serialisasi mutex. Cegah job yang sama diambil scheduler dan aksi manual secara bersamaan.
- Tidak ada file backup lokal, data queue, session, kredensial, atau `.env` yang dihapus/diubah.


## 25 Desember 2026 — Manual upload terpilih dari Publishing Queue

### Status akhir
- PR #14: https://github.com/razzaqinspires/nexora-instagram-cli/pull/14 — **merged** ke branch default `main`.
- Branch implementasi: `feature/manual-scheduled-upload`.
- Squash merge commit: `171c307d2dfeedfeab7d2213b7cd158e79744b0e`.
- Head PR yang digabung: `257f682ffe97e4aa555912c893bf7a642f24b321`.
- CI PR #14, run `51727409072`: **5/5 job sukses**. Node.js 20 dan 22 masing-masing **193/193 tests**; Python 3.11, 3.12, dan 3.13 masing-masing **49/49 tests**. Syntax check, offline auth diagnostics, `npm audit` (0 vulnerability), compile, dan `pip check` sukses.
- Tes integration manual upload memastikan session dinonaktifkan dan upload berhenti sebelum request Instagram. Tidak ada posting nyata.
- **Tertunda:** verifikasi runtime di Termux, setelah siklus Autopilot pengguna selesai. Belum ada live upload yang dilakukan selama pengembangan fitur ini.

### Perilaku yang ditambahkan
- `node src/cli.js queue ready` menampilkan job berstatus `QUEUED`, jadwal, judul, dan UUID lengkap. Status lain seperti `pending_approval` dan `needs_review` ditampilkan sebagai jumlah yang tidak eligible.
- `node src/cli.js queue upload-now <full-job-id> --confirm` membuat permintaan manual atomik untuk tepat satu job. Menu Publishing Queue menyediakan pilihan yang meminta konfirmasi teks `PUBLISH NOW`.
- Jika worker Autopilot aktif, request mailbox menunggu polling worker berikutnya. Jika tidak ada worker aktif, CLI menjalankan queue-only one-shot terbatas ke UUID tersebut, bukan semua job due lain.
- Mailbox berada pada `data/manual-publish-requests/` (konfigurasi: `scheduler.manualPublishRequestDir`). Proses CLI kedua tidak menulis langsung ke publishing queue; hanya worker pemegang scheduler lock yang menerapkan request dan menyimpannya sebelum mengarsipkan request.
- Request manual diprioritaskan sebagai due-now tanpa mengubah slot jadwal asli saat menunggu. Request hanya diterima untuk job `QUEUED`; job approval/review/uploading tidak bisa dipilih.
- Permission Gate, pemeriksaan file/path/video, session, opsi publikasi, dan Instagram Session Mutex tetap berlaku. Jika gate menahan job, request manual dibersihkan ketika status berubah menjadi `pending_approval`; approval berikutnya tidak memicu upload tersembunyi.
- Jika upload gagal sebelum request publikasi dimulai, percobaan manual tidak diputar ulang terus-menerus. Job kembali ke antrean dengan slot rutin berikutnya dan metadata manual dihapus. Jika kegagalan ambigu, job masuk `needs_review`.

### File berubah
- Baru: `src/instagram-manual-publish.js`
- Baru: `tests/instagram-manual-publish.test.js`
- Baru: `tests/instagram-queue-manual-upload.integration.test.js`
- Ubah: `src/cli.js`, `src/instagram-scheduler.js`, `tests/instagram-scheduler.test.js`, `config/config.example.json`, `package.json`, `README.md`, `PROJECT_STATE.md`.

### Pengujian dan keselamatan
- Unit test mailbox meliputi atomic request creation, apply + archive, idempotency, invalid target state, dan persist failure.
- Scheduler tests mencakup pemilihan queued job yang diminta, prioritas request, validasi metadata, dan perlindungan slot tetap dari missed-slot reconciliation.
- CLI integration test menggunakan konfigurasi, queue, permission store, history, scheduler lock, request directory, dan file video fixture terisolasi. Session dinonaktifkan untuk memastikan upload function berhenti sebelum request ke Instagram; tidak ada publikasi nyata.
- GitHub Actions PR #14 (run `51727409072`) memverifikasi 193/193 tests pada Node.js 20 dan 22 serta 49/49 pada Python 3.11, 3.12, dan 3.13. Tes khusus `queue upload-now`, pemilihan job, validasi metadata request, dan perlindungan slot manual lulus.
- Semua file fixture menggunakan nama acak dan teardown hanya menghapus path fixture tersebut; tidak menyentuh queue, lock, session, backup, atau media produksi pengguna.
- Post-merge CI run `51727653975` pada squash merge commit `171c307d2dfeedfeab7d2213b7cd158e79744b0e` juga selesai **5/5 job sukses**.

### Langkah berikutnya
1. Verifikasi post-merge CI run `51727653975`.
2. Setelah siklus Autopilot lokal pengguna selesai, periksa `git status`, lalu fast-forward Termux ke `main` tanpa menghapus backup lokal.
3. Uji `queue ready` dan jalur upload-now dengan fixture/dry-run atau tanpa session terlebih dahulu. Jangan kirim posting sungguhan saat smoke test; live upload hanya dengan konfirmasi eksplisit pengguna.

## 25 Desember 2026 — Perbaikan pemilihan nomor job pada menu upload manual

### Temuan runtime
- Pengguna menjalankan `npm test` pada branch lokal `main`: 193/193 lulus.
- Pada menu `Publishing Queue`, daftar menampilkan nomor urut `01..17`, tetapi prompt meminta UUID lengkap. Pengguna memasukkan `17`, lalu mengetik `PUBLISH NOW`; handler menolak karena menerima angka tersebut sebagai job ID, bukan UUID.
- Ini ketidaksesuaian UX antara nomor urut yang ditampilkan dan input prompt, bukan kegagalan upload/Permission Gate. Tidak ada request manual yang dibuat dan tidak ada postingan dikirim karena validasi menolak perintah sebelum worker dimulai.

### Perubahan di branch perbaikan
- Branch: `fix/manual-upload-menu-index-selection`, dibuat dari `main`.
- Menu interaktif sekarang menerima nomor urut 1..N atau UUID lengkap. Nomor dipetakan ke job pada daftar `QUEUED` yang sama dengan urutan sort `printReadyQueue`.
- Daftar siap upload dan fungsi pencetakan memakai helper pengurutan yang sama; helper mengembalikan daftar terurut untuk resolusi pilihan.
- Menu menampilkan UUID job terpilih sebelum meminta konfirmasi LIVE `PUBLISH NOW`.
- Pilihan kosong atau tidak valid tidak mengubah queue. Konfirmasi selain `PUBLISH NOW` membatalkan tanpa membuat mailbox request.
- Perintah CLI langsung `queue upload-now <full-job-id> --confirm` tetap mensyaratkan UUID lengkap; tidak ada perubahan pada Permission Gate, worker, scheduler lock, atau mutex.
- Ditambahkan integration test dengan queue dan request directory terisolasi: memilih `1` harus menampilkan UUID yang benar, lalu `CANCEL` memastikan tidak ada request atau perubahan status.
- PR #15 merged ke `main` dengan squash commit `ea6366b60c120ae3621f10c330d762dd3ac8cbaa`. PR CI run `51729241812`: **5/5 job sukses**; Node.js 20 dan 22 masing-masing 194/194 tests, Python 3.11/3.12/3.13 sukses. Test baru `interactive manual upload accepts the displayed queue number...` lulus di kedua versi Node; dependency audit 0 vulnerability.
- Post-merge CI run `51729331293` pada squash merge commit `ea6366b60c120ae3621f10c330d762dd3ac8cbaa` selesai **5/5 job sukses**: Node.js 20/22 dan Python 3.11/3.12/3.13. Tidak ada upload Instagram nyata dijalankan.

### File perubahan
- `src/cli.js`
- `tests/interactive-menu.integration.test.js`
- `README.md`
- `PROJECT_STATE.md`


## 25 Desember 2026 — Embedded NEXORA Bridge / in-process SDK

### Status
- Branch: `feature/embedded-nexora-bridge`, dibuat dari branch default `main`.
- Base main saat branch dibuat: `cc95af1e1f7a6940a613232ce36098f0fdb1274a`.
- Perbandingan GitHub: branch fitur berada di depan `main` dan tidak tertinggal commit; diff berisi 11 file.
- **Selesai di GitHub:** PR #16 telah di-squash-merge ke `main` pada 25 Desember 2026.
- Merge commit: `45366f9e4554d32c65dbfcbff1d4c7ea4b2c75a8`.
- PR: https://github.com/razzaqinspires/nexora-instagram-cli/pull/16.
- **Tertunda:** validasi instalasi package dari repository host lain dan smoke test pada Termux.
- Tidak ada checkout atau data lokal Termux pengguna yang diubah.

### Arsitektur
- Tambah `src/bridge.js` sebagai satu gerbang publik (`createNexoraBridge`) dengan package entry point `.` dan `./bridge`.
- Tambah `src/bridge.d.ts` dan field package `types` agar konsumen TypeScript mendapat tipe API.
- `src/cli.js` import-safe: import tidak membuka Control Center, memuat `.env`, mengambil/menghapus token remote-control, membaca config runtime, memasang process exit listener, atau memulai HTTP listener.
- CLI dan embedded bridge menggunakan dispatcher command yang sama; fitur tidak diimplementasikan dua kali.
- Export `executeNexoraCommand(command, args, options)` menjalankan command dalam proses Node.js host, mengembalikan `ok/exitCode/data/logs/runId/durationMs`, dan mengirim log ke callback host.
- Pemanggilan bridge diserialisasi karena dispatcher lama berbagi config, output sink, dan process state.
- Output child Python diarahkan melalui callback logger saat embedded; mode CLI biasa tetap mewariskan output ke terminal.
- Output sesi Node legacy yang didukung (restore/login/import/logout) juga memakai callback logger.
- Embedded mode menolak menu interaktif, remote-control-server, dan worker Autopilot kontinu. Autopilot hanya status atau satu siklus; scheduler aplikasi host yang memanggil one-shot berkala.
- Operasi Python CAA tetap dapat meluncurkan child process Python singkat; ini bukan server/service kedua dan tidak memerlukan `npm start`.
- Path config dibatasi di bawah checkout NEXORA. Runtime config, queue, audit, session, dan download default berada di dalam folder vendor NEXORA.
- Tambah MIT License; package tetap `private: true` untuk mencegah accidental npm publish tetapi mendukung local Git submodule/file dependency.

### Keamanan dan autentikasi embedded
- Publikasi fail-closed: upload/pipeline/target, live Autopilot, queue add/approve/upload-now, auto-upload download, setting publikasi, permission grant, dan Permission Gate bypass memerlukan opt-in/konfirmasi eksplisit.
- Convenience methods publikasi memakai `confirmPublish: true`; `permission.approve` memerlukan evidence, approvedBy, dan `allowPermissionGrant: true`; bypass gate memerlukan `allowPermissionBypass: true`.
- Generic `bridge.execute` juga memblokir operasi yang sama kecuali host memberikan `allowPublishing: true`.
- Embedded auth tidak memanggil prompt TTY. Python CAA login memerlukan secret environment host `IG_USERNAME` dan `IG_PASSWORD`; bila 2FA aktif, `IG_VERIFICATION_CODE` juga diperlukan. Python CLI menolak login non-interaktif tanpa secret yang diperlukan.
- Login baru melalui Node legacy diblokir dalam embedded mode karena challenge 2FA dapat memerlukan prompt TTY. Verifikasi sesi Node yang sudah tersimpan masih tersedia. CLI interaktif tetap mempertahankan alur lama.
- `loadEnvFile: true` memuat `.env` dari checkout NEXORA dan menambahkan variabelnya ke environment proses host. Disarankan agar aplikasi host mengelola secret sendiri.
- API host wajib menerapkan autentikasi dan otorisasi sendiri terutama untuk permission grant/bypass, queue approval, dan publikasi. Bridge bukan middleware HTTP.
- Tidak ada password, session, cookie, atau token yang diteruskan sebagai argumen command.

### File perubahan
- Baru: `src/bridge.js`
- Baru: `src/bridge.d.ts`
- Baru: `tests/embedded-bridge.test.js`
- Baru: `python/tests/test_embedded_login_environment.py`
- Baru: `LICENSE`
- Ubah: `src/cli.js`, `src/instagram-session.js`, `python/nexora_instagram_auth/cli.py`, `package.json`, `README.md`, `PROJECT_STATE.md`.

### Tes yang ditambahkan
- Import `src/cli.js` pada proses Node baru tidak memulai Control Center dan tidak mengambil alih `NEXORA_CONFIG_PATH` milik host.
- Bridge menjalankan `queue ready`, mengembalikan data, dan meneruskan log ke callback host.
- Pemanggilan concurrent diserialisasi dan log tiap command tetap terisolasi.
- Publikasi, permission grant, dan Permission Gate bypass ditolak secara default. Permission grant hanya berjalan setelah explicit host consent dan harus menyertakan evidence/approvedBy.
- Worker kontinu dan command server kedua ditolak.
- `close()` menonaktifkan bridge tanpa menghapus config/runtime data.
- Tes Python menguji login non-interaktif tanpa username/password, tanpa kode 2FA, dan penggunaan kode dari secret environment. `perform_login` dimock; tidak menghubungi Instagram.
- Semua fixture diarahkan ke path bernama acak dan dibersihkan hanya oleh teardown test.

### Contoh integrasi
- Host memasang NEXORA sebagai git submodule di `vendor/nexora-instagram-cli`, lalu menginstall local file dependency.
- Host mengimpor `createNexoraBridge` dan memakai logger/HTTP routes milik host sendiri.
- Tidak ada `npm start`, proses server NEXORA kedua, atau HTTP listener tambahan.
- Contoh penggunaan, method map, TypeScript declarations, batas keamanan, dependencies Python, dan data storage dijelaskan pada bagian Embedded Bridge di `README.md`.

### Verifikasi
- Static review GitHub: branch fitur berada di depan `main` dan tidak tertinggal commit; diff berisi 11 file.
- GitHub Actions PR #16, run `51776258727`: **5/5 job sukses** setelah dua perbaikan hasil diagnosis CI awal.
- GitHub Actions pasca-merge `main`, run `51778280012`: **5/5 job sukses** (Node.js 20/22 dan Python 3.11/3.12/3.13).
- Node.js 20 dan 22 masing-masing **201/201 tests**; `npm run check`, offline auth diagnostics, dan dependency audit sukses dengan **0 vulnerability**.
- Python 3.11, 3.12, dan 3.13 masing-masing **52 tests OK**; `compileall` dan `pip check` sukses.
- CI awal run `51776118517` menemukan dua masalah: Node `process.exitCode` tidak boleh dihapus dan guard konfirmasi yang melempar sinkron. Keduanya diperbaiki; run `51776258727` memverifikasi perbaikannya.
- Lingkungan kerja ini tidak dapat mengakses GitHub melalui clone lokal karena kegagalan resolusi DNS; local test belum dilakukan.
- **Selesai:** review PR dan merge ke `main`.
- **Tertunda:** integrasi nyata dari repository host terpisah, verifikasi TypeScript consumer, dan runtime Termux.
- Tidak ada Instagram login, download, atau publikasi nyata selama implementasi bridge.

## 25 Desember 2026 — Embedded SDK package contract hardening

### Status
- Branch: `feature/embedded-sdk-package-contract`, dibuat dari `main` setelah PR #16 berhasil merge.
- Base branch diverifikasi identik dengan `main` sebelum perubahan (0 ahead / 0 behind).
- **Sedang dikerjakan:** memastikan package self-reference dan TypeScript resolver menggunakan deklarasi publik yang benar.
- **Tertunda:** GitHub Actions, pemeriksaan hasil PR, dan validasi consumer TypeScript pada aplikasi host.

### Perubahan
- `package.json` sekarang memakai conditional exports `types`, `import`, dan `default` untuk root package dan subpath `./bridge`.
- `tests/embedded-bridge.test.js` menambahkan uji import memakai nama package `nexora-instagram-cli` dan `nexora-instagram-cli/bridge`, memverifikasi keduanya menunjuk fungsi publik yang sama, serta memeriksa file deklarasi TypeScript benar-benar tersedia.
- Tidak mengubah engine, perilaku publikasi, Permission Gate, session, antrean, atau data pengguna.
- Tidak ada autentikasi Instagram atau publikasi nyata pada tes ini.

### Verifikasi
- Sebelum perubahan, branch baru identik dengan `main`.
- Tes package-level baru belum dijalankan lokal; menunggu CI pada PR.
- Termux dan aplikasi host nyata belum diuji.

## 25 Desember 2026 — SDK package contract hardening merged

### Status
- PR #17 berhasil di-squash-merge ke `main` pada 25 Desember 2026.
- Merge commit: `6796ec8b4c36f8efa6cfd7d2e17c70029088a9e8`.
- PR: https://github.com/razzaqinspires/nexora-instagram-cli/pull/17.
- Branch kerja: `feature/embedded-sdk-package-contract`.
- CI PR #17 run `51778537875`: **5/5 job sukses** (Node.js 20/22 dan Python 3.11/3.12/3.13).

### Perubahan yang sudah masuk main
- Package exports root `.` dan subpath `./bridge` sekarang memiliki conditional `types`, `import`, dan `default`.
- TypeScript resolver modern dapat mengambil `src/bridge.d.ts` melalui kondisi `types` pada `exports`.
- Tes integrasi mengimpor package menggunakan nama `nexora-instagram-cli` dan `nexora-instagram-cli/bridge`, memverifikasi kedua entry menunjuk fungsi bridge yang sama, serta memeriksa file deklarasi tipe tersedia.
- Tidak ada perubahan pada command engine, session, antrean, Permission Gate, atau alur publikasi.

### Status verifikasi dan pekerjaan berikutnya
- **Selesai:** PR #16 embedded bridge merge + CI pasca-merge 5/5 sukses.
- **Selesai:** PR #17 package exports + package self-reference test + CI 5/5 sukses.
- **Tertunda:** verifikasi TypeScript consumer dengan compiler pada proyek host terpisah.
- **Tertunda:** smoke test install Git submodule/local package pada repository host sungguhan dan Termux.
- **Belum dilakukan:** login Instagram, download, atau publikasi nyata melalui bridge.

## 26 Desember 2026 — Embedded SDK consumer validation

### Status
- Branch aktif di GitHub: `feature/embedded-sdk-consumer-validation`.
- Base branch: `main`, commit saat branch dibuat: `ec72aa4d681326c0e56b697fd8135c34bd3ca975`.
- Pemeriksaan compare GitHub: **8 commit ahead, 0 behind**, 6 file perubahan fitur sebelum pembaruan state ini.
- `main` tetap menjadi branch default; branch kerja ini belum digabung.
- Tidak ada perubahan pada checkout Termux atau data lokal pengguna.
- **Sedang dikerjakan:** validasi package dari perspektif aplikasi host terpisah dan strict TypeScript consumer.

### Perubahan
- Tambah `tests/fixtures/embedded-sdk-consumer/consumer.mts` untuk mengimpor root package dan subpath `nexora-instagram-cli/bridge`, memvalidasi tipe bridge, options, log context, command result, auth, queue, dan search.
- Tambah `tests/fixtures/embedded-sdk-consumer/tsconfig.json` dengan `strict: true`, NodeNext resolution, dan `skipLibCheck: false`.
- Tambah script `npm run check:types` yang memakai TypeScript 5.9.3 secara pinned melalui npx; tidak menambah dependency runtime atau mengubah package lock.
- CI Node matrix menjalankan TypeScript consumer check setelah syntax check.
- Tambah integration smoke test yang membuat host project sementara di luar repository, memasang symlink package lokal di `node_modules`, lalu mengimpor kedua entry dari working directory host terpisah.
- README menjelaskan perintah validasi TypeScript dan host package import.
- Tes ini tidak menjalankan login Instagram, download, atau publikasi nyata.

### File perubahan
- `.github/workflows/ci.yml`
- `README.md`
- `package.json`
- `tests/embedded-bridge.test.js`
- `tests/fixtures/embedded-sdk-consumer/consumer.mts`
- `tests/fixtures/embedded-sdk-consumer/tsconfig.json`
- `PROJECT_STATE.md` (catatan status ini)

### Verifikasi
- GitHub Actions PR #18, run `51943214612`: **5/5 job sukses**.
- Node.js 20 dan 22: `npm run check` sukses, `npm run check:types` sukses, **203/203 Node tests** masing-masing, offline auth diagnostics sukses, dan dependency audit **0 vulnerability**.
- Python 3.11, 3.12, dan 3.13: masing-masing **52 tests OK**, `compileall` dan `pip check` sukses.
- Host package smoke test sukses dari working directory terpisah; root export dan `./bridge` menghasilkan fungsi publik yang sama.
- PR #18 dibuat dan GitHub melaporkan mergeable; CI sudah hijau. Menunggu satu CI ulang setelah pencatatan state ini, lalu squash-merge ke `main` sesuai arahan integrasi ke branch default.
- **Tertunda:** verifikasi instalasi Git submodule/local dependency pada Termux dan repository host nyata.
- Tidak mengubah konfigurasi atau data akun Instagram.

## 26 Desember 2026 — Embedded SDK consumer validation merged

### Status
- PR #18 `test(sdk): validate external Node and TypeScript consumers` berhasil di-squash-merge ke `main`.
- Merge commit: `f46315a4ba308b7027608503bdca0e7e98121e51`.
- PR: https://github.com/razzaqinspires/nexora-instagram-cli/pull/18.
- Branch kerja: `feature/embedded-sdk-consumer-validation`.
- PR CI run `51943373804`: **5/5 job sukses** sebelum merge.
- Main post-merge CI run `51943539216`: **5/5 job sukses** pada commit `812af6a1a6d061c1b0a82a043e4693b82500407f` (Node.js 20/22 dan Python 3.11/3.12/3.13).

### Perubahan yang sekarang tersedia di main
- TypeScript consumer fixture menguji root package dan subpath `nexora-instagram-cli/bridge` dengan strict NodeNext module resolution dan `skipLibCheck: false`.
- Tambah perintah `npm run check:types`, TypeScript 5.9.3 pinned melalui npx.
- CI Node.js 20/22 menjalankan type contract check sebelum unit tests.
- Host smoke test membuat project sementara di luar repository, menautkan package lokal pada `node_modules/nexora-instagram-cli`, lalu mengimpor root dan bridge subpath dari cwd host.
- README menjelaskan validasi host consumer.
- Tidak ada dependency runtime baru, perubahan package lock, akses akun Instagram, download, atau publikasi nyata.

### Verifikasi PR #18
- Node.js 20: syntax check, TypeScript consumer check, offline auth diagnostics, **203/203 tests**, dan npm audit **0 vulnerability**.
- Node.js 22: syntax check, TypeScript consumer check, offline auth diagnostics, **203/203 tests**, dan npm audit **0 vulnerability**.
- Python 3.11, 3.12, dan 3.13: masing-masing **52 tests OK**, compileall dan pip check sukses.
- Host package import smoke test sukses untuk root export dan `./bridge`.
- PR merge dilakukan setelah semua 5 job CI sukses dan GitHub menyatakan PR mergeable.

### Pekerjaan berikutnya
- **Tertunda:** install Git submodule dan local package dependency pada repository host terpisah sungguhan.
- **Tertunda:** validasi runtime di Termux/Android, termasuk penentuan `NEXORA_PYTHON`, Python dependencies, FFmpeg/ffprobe, dan lokasi runtime storage.
- **Belum dilakukan:** login Instagram, download, atau publikasi nyata melalui embedded bridge.
- Jangan menjalankan publikasi sungguhan dalam smoke test. Pengujian upload hanya boleh dilakukan atas permintaan eksplisit dan dengan konfirmasi.

## 26 Desember 2026 — Embedded host single-server starter

### Status
- Branch: `feature/embedded-host-starter`, dibuat dari `main` commit `8b7ba28808d9e9b07ed91fb5de3b4037d2301aba`.
- GitHub compare saat dicatat: **10 commit ahead, 0 behind**, 8 file berubah sebelum pembaruan state.
- **Sedang dikerjakan:** contoh aplikasi host runnable untuk integrasi lokal via Git submodule/file dependency.
- **Belum digabung:** menunggu GitHub Actions dan review.
- Tidak ada perubahan pada checkout Termux atau data runtime lokal pengguna.

### Implementasi
- Tambah `examples/embedded-host/server.mjs` sebagai aplikasi host Node.js memakai modul bawaan `node:http`; tidak memakai Express atau server NEXORA kedua.
- Server host mengimpor `createNexoraBridge` dari nama package `nexora-instagram-cli`.
- Endpoint read-only: `/health`, `/api/nexora/queue/ready`, `/api/nexora/auth/status`, dan `/api/nexora/doctor`.
- Endpoint NEXORA memerlukan bearer token host minimal 32 byte; perbandingan memakai SHA-256 hash berukuran tetap dan `timingSafeEqual`.
- Bind default `127.0.0.1`; response JSON menerapkan `no-store`, `nosniff`, dan request timeout.
- Starter tidak menyediakan endpoint upload, LIVE Autopilot, permission grant, atau Permission Gate bypass.
- Tambah contoh package manifest dengan local submodule dependency `file:vendor/nexora-instagram-cli`, contoh environment, dan README instalasi/clone/upgrade.
- Tambah `npm run test:embedded-host`: smoke test membangun host sementara di luar checkout, memasang symlink pada lokasi submodule, menjalankan `npm install` lokal, menyalakan satu proses server host, menguji health, bearer auth, queue ready, dan status auth lokal.
- Fixture runtime memakai UUID acak, memeriksa path collision sebelum menulis, memakai config khusus, dan hanya membersihkan file/folder milik fixture. Tidak menghapus config, session, queue, backup, atau data pengguna.
- CI Node 20/22 menjalankan smoke test host setelah TypeScript contract test.
- Dokumentasi root README menautkan contoh host satu-server.

### File perubahan
- `.github/workflows/ci.yml`
- `README.md`
- `package.json`
- `examples/embedded-host/.env.example`
- `examples/embedded-host/README.md`
- `examples/embedded-host/package.json`
- `examples/embedded-host/server.mjs`
- `examples/embedded-host/smoke.mjs`
- `PROJECT_STATE.md` (catatan status ini)

### Verifikasi
- Static GitHub review: 10 commit ahead, 0 behind; seluruh 8 file implementasi sudah tersedia di branch.
- **Belum diklaim lulus:** `npm run test:embedded-host`; tes akan dijalankan GitHub Actions PR #19.
- Smoke test tidak login ke Instagram, tidak mengunduh media, dan tidak memublikasikan konten.
- **Tertunda:** review CI PR, squash-merge jika semua matrix sukses, lalu jalankan `npm run test:embedded-host` pada Termux.
- **Tertunda:** percobaan integrasi ke repository host pengguna yang sesungguhnya; repo host belum ditentukan.

## 26 Desember 2026 — Embedded host starter merged

### Status
- PR #19 `feat(example): add a single-server embedded NEXORA host starter` berhasil di-squash-merge ke `main`.
- Merge commit: `c224d6e9e862daf85b903166314d1ee8f53096ad`.
- PR: https://github.com/razzaqinspires/nexora-instagram-cli/pull/19.
- Branch kerja: `feature/embedded-host-starter`.
- PR CI run `51946454955`: **5/5 job sukses**.
- Main post-merge CI run `51946599163`: **5/5 job sukses**.
- Tidak ada upload atau download Instagram nyata.

### Perubahan yang tersedia di main
- Contoh runnable `examples/embedded-host/server.mjs` memakai Node `http` bawaan dan satu server milik aplikasi host.
- Aplikasi host mengimpor package `nexora-instagram-cli` melalui local submodule dependency `file:vendor/nexora-instagram-cli`.
- Endpoint contoh read-only: health, queue ready, auth status, diagnostics.
- Endpoint API memakai bearer token minimum 32 byte, membandingkan hash dengan `timingSafeEqual`, dan default bind ke `127.0.0.1`.
- Tidak ada route upload/LIVE/permission bypass pada starter.
- Tambah `npm run test:embedded-host` untuk membangun host sementara di luar repository, memasang local dependency, menjalankan satu host server, menguji autentikasi request, queue read, dan local auth status, lalu membersihkan fixture unik.
- Tambah panduan submodule, package dependency, host environment, endpoint, dan smoke test pada `examples/embedded-host/README.md` dan root `README.md`.
- CI Node 20/22 menjalankan smoke test host.

### Verifikasi CI
- PR run `51946454955`: Node 20/22 masing-masing **203/203 tests**, smoke test host lulus, dependency audit **0 vulnerability**; Python 3.11/3.12/3.13 masing-masing **52 tests OK**, compileall dan pip check sukses.
- Post-merge run `51946599163`: hasil sama, **5/5 job sukses**.
- Smoke log mengonfirmasi local dependency berhasil dipasang, satu host HTTP server melayani health dan Bridge routes, request tanpa token ditolak, queue dan status auth lokal dikembalikan, serta tidak ada login/download/publikasi Instagram.

### Verifikasi lokal pengguna
- Pengguna telah menjalankan `git pull --ff-only origin main` dan update menerima 14 file implementasi embedded SDK.
- `npm ci`: sukses, 0 vulnerability.
- `npm run check`: sukses.
- `npm run check:types`: sukses.
- `npm test`: **203/203 tests sukses**.
- Pengujian lokal `npm run test:embedded-host` pada commit PR #19 masih tertunda karena dilakukan setelah rangkaian verifikasi tersebut.
- Tiga backup untracked milik pengguna tetap dipertahankan; tidak ada perintah pembersihan data dijalankan.

### Langkah berikutnya
- **Tertunda:** tarik `main` terbaru ke Termux dan jalankan `npm run test:embedded-host` bersama full test suite.
- **Tertunda:** pasang Git submodule ke repository host yang akan menggunakan NEXORA; repo host spesifik belum dipilih.
- **Belum dilakukan:** login Instagram, download media, atau publikasi nyata dari host.


## 27 Desember 2026 — IDLE MODE dan urutan Saved Reels

### Status
- Branch: `feature/idle-mode-saved-reels-refresh`, dibuat dari `main` terbaru pada saat branch dibuat.
- Base `main` saat branch dibuat: commit dokumentasi `a0c101fc6a3595f8e28156e6365e382553ae91b9`.
- GitHub compare sebelum pembaruan state: **21 commit ahead, 0 behind**, 11 file berubah.
- **Selesai:** PR #20 berhasil di-squash-merge ke `main`.
- Merge commit: `e4e5cc3c88cf0e36a958826a5958f4fd6169fc06`.
- PR: https://github.com/razzaqinspires/nexora-instagram-cli/pull/20.
- CI PR run `52027254715`: **5/5 job sukses**.
- Checkout Termux pengguna tidak diubah oleh pekerjaan remote ini. Status Git lokal setelah pull terakhir belum dikirim ulang; tiga backup untracked yang sebelumnya dilaporkan tetap harus dipertahankan.

### Implementasi
- Tambah `autopilot --idle` dan `npm run autopilot:idle`.
- IDLE MODE menahan terminal pada prompt `nexora-idle>` dan menerima `refresh-reels`, `status`, `help`, serta `exit`.
- IDLE MODE tidak mengakuisisi scheduler lock, tidak memulai watcher/discovery/queue worker, dan tidak membuat request Instagram. Jadwal upload tidak berjalan selama IDLE MODE aktif.
- Tambah `saved-reels refresh` (alias action `check`/`list`) untuk membaca dan menampilkan snapshot Saved Reels saat ini; tidak mengubah watcher baseline atau queue, tidak mengunduh, dan tidak memublikasikan.
- Tambah `bridge.savedReels.refresh()` dan deklarasi TypeScript untuk aplikasi host.
- Continuous LIVE Autopilot kini menjalankan hashtag discovery dahulu. Saved Reels watcher hanya berjalan sesudah scan hashtag berhasil dan cooldown minimum terpenuhi.
- Periodic hashtag discovery tidak lagi membaca Saved Reels sendiri; watcher membaca daftar sesudahnya agar tidak melakukan pembacaan Saved Reels ganda pada scan yang sama.
- Jika hashtag search mengalami error sesi/API, pemeriksaan Saved Reels pada siklus itu dilewati; delay error mengikuti backoff yang sudah ada.
- Default cooldown pada `config/config.example.json` dinaikkan menjadi 900 detik. Pada loop continuous, Saved Reels tetap terikat pada waktu scan hashtag, sehingga tidak lagi polling mandiri setiap 60 detik.
- Autopilot one-shot tetap mempertahankan urutan hashtag lalu Saved Reels dalam satu fungsi discovery.

### File perubahan
- `src/cli.js`
- `src/instagram-autopilot-mode.js`
- `src/bridge.js`
- `src/bridge.d.ts`
- `config/config.example.json`
- `package.json`
- `README.md`
- `tests/instagram-autopilot-mode.test.js`
- `tests/interactive-menu.integration.test.js`
- `tests/embedded-bridge.test.js`
- `tests/fixtures/embedded-sdk-consumer/consumer.mts`
- `PROJECT_STATE.md`

### Verifikasi dan batas
- Ditambahkan unit test untuk memastikan Saved Reels hanya eligible setelah hashtag scan due dan cooldown terpenuhi.
- Ditambahkan integration test IDLE MODE: input prompt, local queue status, tidak membuat watcher state, tidak mengambil Autopilot lock, dan tidak menjalankan Python worker.
- Ditambahkan integration test refresh manual saat session Python dinonaktifkan: perintah gagal aman tanpa mengubah watcher state.
- Ditambahkan menu assertion dan TypeScript consumer call untuk `bridge.savedReels.refresh()`.
- GitHub Actions PR run `52027254715`: Node.js 20 dan 22 masing-masing menjalankan `npm run check`, `npm run check:types`, `npm run test:embedded-host`, dan **206/206 Node tests**; dependency audit menemukan **0 vulnerability**.
- Python 3.11, 3.12, dan 3.13 masing-masing **52 tests OK**, `compileall` dan `pip check` sukses.
- Seluruh lima job CI selesai dengan status sukses sebelum merge.
- Tidak ada login Instagram, download media, atau publikasi nyata selama perubahan ini.

### Pekerjaan berikutnya
- **Berikutnya:** pengguna fast-forward pull `main` ke Termux, lalu menjalankan `npm ci`, `npm run check`, `npm run check:types`, `npm test`, dan `npm run test:embedded-host`.
- **Tertunda:** uji runtime Termux dengan perintah `node src/cli.js saved-reels refresh` setelah memastikan session Python tersedia.
- Tidak ada publikasi Instagram nyata yang dilakukan atau diperlukan untuk verifikasi fitur ini.


## 27 Desember 2026 — Independent Discovery Failure Isolation and Account Safety Guard

### Status
- PR #21 telah di-squash-merge ke `main`.
- Merge commit: `23dc62b3b314e7e4ccddead13538f171a2eab264`.
- PR: https://github.com/razzaqinspires/nexora-instagram-cli/pull/21.
- PR CI run `52051540922`: **5/5 job sukses**; Node.js 20/22 masing-masing 220/220 tes.
- Main post-merge CI run `52051650785`: **5/5 job sukses**.
- Tidak ada perubahan pada checkout Termux atau runtime/data pengguna.

### Perilaku baru
- Hashtag endpoint/parser/implementasi error yang bersifat lokal tidak lagi menghentikan fungsi `discoverAndQueue` sebelum Saved Reels. Hashtag source dilewati untuk siklus tersebut, lalu Saved Reels tetap memperoleh kesempatan.
- Konfigurasi pencarian hashtag yang tidak mendukung atau daftar hashtag yang kosong diperlakukan sebagai hashtag source tidak tersedia; sumber Saved Reels tetap dapat diperiksa.
- Kegagalan lokal pada daftar Saved Reels hanya menandai Saved Reels source error. Hashtag candidates yang sudah didapat tetap dapat diproses dan discovery berikutnya tetap aktif.
- Error lokal ketika memeriksa metadata kandidat hashtag melewati kandidat itu dan tidak memblokir sumber Saved Reels.
- Error lokal ketika memproses kandidat Saved Reels tidak mematikan Hashtag Discovery. Watcher tidak menyimpan state/acknowledgement ketika pipeline Saved Reels melempar error sebelum siklus selesai.
- Prasyarat bersama yang benar-benar mematikan pipeline (misalnya discovery/publish/watermark wajib dinonaktifkan) tetap menghentikan dua sumber pada siklus tersebut.

### Global Account Safety Guard
- Tambah `src/instagram-account-safety.js` untuk klasifikasi error dengan status `source`, `account`, atau `session` dan eksekusi sumber independen.
- Sinyal global meliputi HTTP 429/rate limit/throttling, challenge/checkpoint/2FA/consent, login/session invalid/expired, serta Session Mutex timeout/metadata/ownership errors.
- Error endpoint, format SERP/parser, HTTP 5xx, timeout jaringan generik, dan kegagalan implementasi tanpa sinyal akun eksplisit tetap source-local.
- Pause default minimal **15 menit**. Batas pause hanya dapat diperpanjang oleh sinyal baru; tidak dipendekkan oleh error berikutnya.
- Pause disimpan atomik di `data/instagram-account-safety.json`; file hanya berisi schema, waktu pause, kategori, sumber, dan timestamp. Tidak berisi kredensial, token, cookie, atau session.
- File state dimuat sebelum Autopilot bekerja. State yang rusak, oversized, symlink, atau schema tidak valid membuat Autopilot gagal tertutup tanpa menghapus file tersebut.
- File dibuat dengan permission 0600; direktori `data/` yang sudah ada tidak diubah permission-nya. Temporary file dibuat unik dan hanya temporary file milik operasi yang dibersihkan.
- Saat pause aktif: Hashtag Discovery, Saved Reels Watcher, dan upload terjadwal Autopilot ditahan; queue polling lokal tetap berjalan. `saved-reels refresh` manual juga menghormati pause.
- Jika Publisher menerima sinyal global, job terkait dipindahkan ke `needs_review`, request manual dilepas, tidak ada job due berikutnya yang dicoba, dan pause disimpan sebelum queue state diperbarui.
- `runAutopilotIteration` tidak menjalankan discovery jika Publisher awal memicu safety stop, dan tidak menjalankan Publisher kedua jika discovery memicu safety stop.
- Jika penyimpanan state keselamatan gagal, Autopilot dihentikan/fail-closed pada proses yang berjalan dan tidak melanjutkan request Instagram.

### File perubahan
- `src/instagram-account-safety.js` (baru)
- `src/cli.js`
- `src/instagram-autopilot-mode.js`
- `tests/instagram-account-safety.test.js` (baru)
- `tests/instagram-autopilot-mode.test.js`
- `package.json`
- `README.md`
- `PROJECT_STATE.md`

### Tes yang ditambahkan/diubah
- Unit tests untuk source-local endpoint/parser/network errors, rate limit, checkpoint/challenge, login/session invalidation, dan Session Mutex integrity errors.
- Unit tests untuk kegagalan Hashtag lokal diikuti sukses Saved Reels; error Saved Reels lokal tidak mengubah hasil hashtag; account-wide error menghentikan sumber berikutnya.
- Persistence tests untuk save/load state, round-trip setelah restart, file permission 0600, corrupt state fail-closed, dan penolakan symlink tanpa mengubah target.
- Autopilot iteration tests memastikan Publisher safety stop sebelum discovery tidak menjalankan discovery; safety stop pada Publisher kedua diteruskan ke scheduler.
- `npm run check` kini juga memeriksa syntax `src/instagram-account-safety.js`.
- Tidak ada Instagram login, download, atau publikasi nyata di dalam tes.

### Verifikasi
- PR run `52051540922`: Node.js 20 dan 22 masing-masing `npm run check`, `npm run check:types`, `npm run test:embedded-host`, **220/220 tes**, audit dependency **0 vulnerabilities**.
- Python 3.11, 3.12, dan 3.13 masing-masing **52 tests OK**, compileall dan `pip check` sukses.
- Post-merge run `52051650785`: **5/5 job sukses** dengan hasil matrix yang sama.
- Static review meliputi jalur Hashtag Discovery, Saved Reels watcher, metadata/download candidate handling, Publisher, Session Mutex, dan persistent safety-state helper.
- Lingkungan kerja ini tidak menjalankan clone lokal/Termux. Tidak ada file backup atau user runtime yang disentuh.

### Pekerjaan berikutnya
- **Tertunda:** pengguna fast-forward pull `main` terbaru ke Termux dan menjalankan pemeriksaan lokal.
- **Tertunda:** verifikasi runtime Saved Reels pada Termux menggunakan sesi yang sudah tersedia. Tidak dijalankan selama implementasi/CI.
- Tidak ada login, download, atau publikasi Instagram nyata yang dilakukan selama pengujian ini.


## 27 Desember 2026 — Independent Discovery Safety Guard PR #21 verification

### Status
- PR #21: https://github.com/razzaqinspires/nexora-instagram-cli/pull/21 — **merged**.
- Merge commit: `23dc62b3b314e7e4ccddead13538f171a2eab264`.
- Branch kerja: `fix/independent-discovery-safety-guard`, base `main` commit `e5243d4b36b586e4815feead36fb97b7794a65b0`.
- PR CI run `52051540922`: **5/5 job sukses**.
- Main post-merge CI run `52051650785`: **5/5 job sukses**.
- CI run 1 `52051310706` menemukan satu kegagalan test fixture (219/220); diperbaiki dengan counter Publisher khusus, lalu run 2 lulus.
- Tidak ada perubahan pada checkout Termux, kredensial, session, atau runtime data pengguna.

### Hasil CI PR dan post-merge
- PR run `52051540922`: Node.js 20 dan 22 masing-masing `npm run check`, `npm run check:types`, `npm run test:embedded-host` sukses, **220/220 tests**, dependency audit **0 vulnerabilities**.
- Python 3.11, 3.12, dan 3.13: masing-masing **52 tests OK**, compileall dan `pip check` sukses.
- Main post-merge run `52051650785`: **5/5 job sukses**; Node.js 20/22 kembali 220/220 dan audit 0 vulnerabilities.
- Tidak ada Instagram login, download media, atau publikasi nyata di dalam CI.

### Ringkasan implementasi yang telah diuji
- Kegagalan source-local Hashtag (endpoint/metode tidak tersedia, format respons/parser, konfigurasi hashtag/search, error operasi lokal/generic network/5xx) tidak otomatis memblokir Saved Reels pada siklus yang sama.
- Kegagalan source-local Saved Reels tidak menghentikan Hashtag Discovery di siklus selanjutnya; state watcher tidak diakui ketika proses item gagal.
- Sinyal global 429/rate limit, challenge/checkpoint/2FA/consent, login/session invalidation, dan Session Mutex integrity membuka jeda minimal 15 menit.
- Pause disimpan atomik di `data/instagram-account-safety.json`, dengan metadata terbatas tanpa token/cookie/session. File corrupt, oversized, symlink, atau schema invalid menyebabkan Autopilot fail-closed tanpa penghapusan data.
- Selama pause, Autopilot menahan kedua discovery source dan scheduled publishing, tetapi tetap melakukan queue polling lokal. Manual Saved Reels refresh menghormati pause.
- Error global pada Publisher memindahkan job yang terdampak ke `needs_review`, menyimpan pause, dan menghentikan job due berikutnya.
- Error rate-limit/challenge yang muncul saat metadata/download kandidat juga memicu Global Safety Guard, tidak hanya error pada list request.
- `runAutopilotIteration` tidak menjalankan discovery jika Publisher awal memicu pause dan tidak menjalankan Publisher kedua jika discovery memicu pause.

### Pekerjaan berikutnya
- **Tertunda:** pengguna menarik `main` terbaru ke Termux setelah memeriksa `git status`.
- Pertahankan tiga backup untracked yang pernah dilaporkan; jangan menghapus file backup.
- **Tertunda:** verifikasi runtime Termux menggunakan sesi Instagram yang sudah tersedia. Tidak ada operasi Instagram live yang diperlukan untuk CI.


## 27 Desember 2026 — Rekonsiliasi Control Center, Embedded API, dan handoff lokal

### Sumber dan kondisi repository
- Repository: `razzaqinspires/nexora-instagram-cli`; default branch: `main`.
- HEAD `main` saat audit: `2797f9ba92f1267fce71ff70159f80a6341c9851` (`docs(state): record merged independent discovery safety guard`).
- PR #3 (konsolidasi CLI, Permission Gate, Autopilot, Spectrum Logger, dan Remote Control API) telah merged ke `main`; PR #21 (isolasi error discovery dan Global Account Safety Guard) juga telah merged.
- Ref lama `feature/watermark-space-grotesk-circle` masih berada pada commit `6986863f2dfbac2dc79cb08a2cdaf246f03abe4d`; perbandingan remote setelah commit audit ini menunjukkan `main` 50 commit di depan dan 0 commit di belakang. Untuk pengembangan berikutnya gunakan `main`, bukan ref feature lama.
- Lampiran lokal yang dibaca pada sesi ini terakhir diperbarui 17 Desember 2026; Project Library copy yang tersedia bertanggal 16 Desember. Keduanya lebih lama daripada handoff GitHub ini.
- Tidak ada checkout repository yang ter-mount pada workspace sesi ini. Karena itu `git status` perangkat Termux dan perubahan lokal/untracked terbaru **tidak dapat diverifikasi dari sini**. Tidak ada file, backup, credential, session, atau runtime data lokal pengguna yang diubah.

### Verifikasi integrasi `npm start`
- `package.json` versi `1.23.0` menetapkan `start: node src/cli.js`.
- `npm start` membuka Interactive Control Center dengan 10 kategori: Discovery & Search, Media Operations, Account & Session, Publishing Queue, Autopilot & Scheduler, Permission Gate, Configuration, Diagnostics & Health, Remote Control API, dan Command Reference.
- Kategori 5 memiliki menu Autopilot: status, dry-run one-shot/continuous, queue-only LIVE one-shot/continuous, Autopilot LIVE one-shot/continuous, IDLE MODE, dan Saved Reels refresh read-only.
- Kategori 9 menyediakan entry untuk menjalankan Remote Control API lokal.
- `tests/interactive-menu.integration.test.js` memverifikasi seluruh kategori, akses submenu, pembatalan LIVE tanpa frasa konfirmasi, alur queue-only, IDLE tanpa worker/request Instagram, dan Saved Reels refresh tanpa session yang tersedia.
- Verifikasi CI PR #9 untuk Control Center: run `51552255212`, 5/5 jobs sukses; Node.js 20/22 masing-masing 166/166 tes lulus.
- Perilaku LIVE tetap memerlukan frasa konfirmasi interaktif. Jangan menjalankan LIVE selama smoke test.

### Verifikasi Embedded API / SDK
- `package.json` mengekspor entry package root dan subpath `./bridge`, dengan deklarasi TypeScript `src/bridge.d.ts`.
- `createNexoraBridge()` menyediakan dispatcher dan API terstruktur untuk search, auth, Permission Gate, queue, media, Saved Reels, Autopilot, configuration, doctor, dan help.
- Embedded bridge tidak membuka Control Center atau server kedua. Aplikasi host mempertahankan server HTTP/worker miliknya sendiri; pemanggilan Bridge diserialisasi.
- Aksi yang dapat menjadwalkan, mengunggah, memublikasikan, atau memberi bypass Permission Gate ditolak secara default dan memerlukan konfirmasi eksplisit. Permission Gate dan validasi izin per-Reel tetap berlaku.
- `examples/embedded-host/server.mjs` adalah contoh satu-server dengan bearer token minimal 32 byte, default bind `127.0.0.1`, dan endpoint read-only untuk health, queue ready, auth status, serta doctor. Contoh ini sengaja tidak membuka upload, Permission Gate bypass, atau Autopilot LIVE.
- `npm run check:types` memeriksa consumer TypeScript eksternal. `npm run test:embedded-host` memasang package dari submodule lokal di project host sementara, menjalankan satu host server, dan menguji bearer auth serta Bridge read-only routes. `tests/embedded-bridge.test.js` juga memverifikasi serialization, API output/logging, default deny untuk publikasi/bypass, dan disposal.
- Integrasi package/host contoh ini **terverifikasi di CI**, tetapi belum berarti API telah dipasang ke repository aplikasi host milik pengguna. Repository host aktual belum diidentifikasi dalam handoff; contoh HTTP hanya read-only.
- Remote Control API lokal untuk integrasi Ocarliz adalah fitur terpisah dari Embedded Bridge. Listener tetap dibatasi ke `127.0.0.1`; akses lintas perangkat membutuhkan HTTPS tunnel tepercaya dan kontrol akses.

### CI terbaru
- Main post-merge CI untuk PR #21: run `52051650785`, 5/5 jobs sukses. Node.js 20/22 masing-masing menjalankan syntax check, type contract, embedded-host smoke test, **220/220 tes**, dan dependency audit 0 vulnerabilities. Python 3.11/3.12/3.13 masing-masing 52 tes, compileall, dan `pip check` sukses.
- Pembaruan dokumentasi pada HEAD `2797f9ba92f1267fce71ff70159f80a6341c9851`: CI push run `52051770285` (run #249) selesai sukses, 5/5 jobs.
- Commit audit dokumentasi `655050798b6f7ef749a8690913bcfb65d9584352` dan commit koreksi state ini hanya mengubah `PROJECT_STATE.md`; GitHub tidak melaporkan workflow run atau status check baru untuk keduanya. Tidak ada perubahan kode runtime; bukti CI kode tetap run #249 dan post-merge #52051650785.
- Seluruh tes CI di atas menggunakan fixture/offline flow. Tidak ada login Instagram, download media, atau publikasi nyata.

### Pekerjaan yang masih tertunda
- **Tertunda — Termux:** pengguna perlu memeriksa `git status`, menarik `main` terbaru, dan menjalankan full verification lokal. Tiga backup berikut tetap wajib dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- **Tertunda — Instagram runtime read-only:** jalankan `node src/cli.js saved-reels refresh` setelah pull dan setelah memastikan session Python yang sudah ada. Ini membaca metadata Saved Reels; tidak mengunduh, membuat queue, atau memublikasikan. Hentikan pengujian bila Instagram mengembalikan 401, rate limit, challenge, atau checkpoint; jangan lakukan login ulang/retry agresif.
- **Tertunda — host API aktual:** integrasikan submodule/Bridge ke repository host aplikasi yang benar setelah repository tersebut ditetapkan. Jangan menganggap contoh host sudah menjadi integrasi produksi pengguna.

### Langkah sinkronisasi aman di Termux
Jalankan pemeriksaan status terlebih dahulu. Bila ada perubahan tracked yang belum disimpan, berhenti dan tinjau sebelum berpindah branch atau menarik kode. Jangan gunakan `git clean`, `git reset --hard`, atau menghapus backup.

```bash
cd ~/nexora-instagram-cli
git status -sb
git fetch origin

if git show-ref --verify --quiet refs/heads/main; then
  git switch main
else
  git switch --track -c main origin/main
fi

git pull --ff-only origin main
npm ci
npm run check
npm run check:types
npm test
npm run test:embedded-host
python -m unittest discover -s python/tests -v
node src/cli.js permission status
```

Setelah seluruh pemeriksaan lokal lulus, uji tampilan `npm start` lalu jalankan satu pembacaan Saved Reels secara read-only. Jangan jalankan Autopilot LIVE atau upload sebagai bagian dari smoke test.


## 27 Desember 2026 — Hasil verifikasi Termux pengguna setelah fast-forward main

### Git dan sinkronisasi lokal
- Pengguna menjalankan `git status -sb` sebelum pull: branch `main...origin/main`, tidak ada tracked modification; tiga backup berikut tetap untracked dan dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- `git fetch origin` mengambil pembaruan sampai `origin/main` pada `94da76f95e2989eb1a4117f6c5340f7c4b7d7353`.
- `git pull --ff-only origin main` berhasil fast-forward dari `2797f9b` ke `94da76f`; hanya `PROJECT_STATE.md` berubah (70 baris ditambahkan).
- `npm ci` sukses; audit melaporkan **0 vulnerabilities**.
- `npm run check`: sukses.
- `npm run check:types`: sukses.
- `npm test`: **220/220 lulus**, 0 gagal, 0 skipped.
- `npm run test:embedded-host`: sukses; package dependency host lokal terpasang, satu host server melayani Bridge routes, bearer auth menolak request tanpa token, queue/auth status read-only berhasil.
- `python -m unittest discover -s python/tests -v`: **52/52 lulus**.
- `node src/cli.js permission status`: Permission Gate saat ini **DISABLED — DEBUG BYPASS**; terdapat 2 record izin (1 revoked, 1 approved). Ini adalah konfigurasi/runtime pengguna, bukan kegagalan test.
- Tidak ada perubahan terhadap tiga backup untracked pada output yang dilaporkan.

### Smoke test runtime read-only yang berhasil
- `node src/cli.js saved-reels refresh` sukses dengan session akun `@xarvionex`.
- Membaca 1 koleksi, 20 item diperiksa, 20 Reel valid, 0 dilewati.
- Perintah menegaskan tidak mengubah koleksi, queue, watcher state, mengunduh, atau memublikasikan.
- URL, akun, caption, dan metadata hasil adalah data runtime privat; jangan menyalin daftar Saved Reels ke log publik atau commit Git.

### Temuan discovery hashtag
- Pengguna kemudian memilih Autopilot LIVE berkelanjutan dari menu `npm start` dan memasukkan konfirmasi `PUBLISH`.
- Kelima hashtag konfigurasi (`#mechine`, `#robotic`, `#engine`, `#ai`, `#coding`) mengembalikan 0 item pada Instagram Reels SERP dalam siklus itu.
- Public fallback: ketiga endpoint DuckDuckGo gagal dengan `CERT_HAS_EXPIRED`; Bing dan Google menghasilkan `NO_EXTRACTABLE_RESULTS`. Status fallback dilaporkan `PARTIAL_UNAVAILABLE`, bukan keberhasilan pencarian kosong.
- Ini merupakan indikasi masalah validasi rantai sertifikat TLS dari jaringan/runtime Termux menuju endpoint DuckDuckGo. Belum dapat disimpulkan apakah penyebabnya CA bundle perangkat, waktu sistem, inspeksi TLS jaringan, atau sertifikat endpoint. Jangan menonaktifkan verifikasi TLS (`NODE_TLS_REJECT_UNAUTHORIZED=0`) sebagai perbaikan.

### Temuan Autopilot LIVE dan status yang belum diketahui
- Log menunjukkan Autopilot LIVE aktif, dengan jadwal 09:00, 12:00, 18:00 Asia/Jakarta dan pemeriksaan antrean setiap 30 detik.
- Permission Gate tercatat DISABLED sehingga log menampilkan owner DEBUG BYPASS dan melewati validasi izin serta konfirmasi queue untuk jalur Autopilot tersebut.
- Saved Reels watcher mendeteksi satu item baru: `https://www.instagram.com/reel/DhPSunOipak/` dari `@flyingkyxz`.
- NEXORA berhasil mengunduh file `flyingkyxz_4057544157337130660.mp4`, mengambil caption/hashtags dan metadata, lalu mulai merender watermark XARVIONEX Space Grotesk.
- Log pengguna terpotong saat tahap `[EDIT]` watermark; **belum ada bukti hasil watermark selesai, job masuk queue, atau publikasi berlangsung/tidak berlangsung**. Status akhir wajib diperiksa di perangkat setelah proses LIVE dihentikan.
- Pada waktu log sekitar 20:47 WIB tanggal 27 Desember 2026, semua slot hari itu sudah lewat. Slot rutin berikutnya adalah 28 Desember 2026 pukul 09:00 Asia/Jakarta. Bila job terjadwal berstatus eligible dan Autopilot dibiarkan aktif, ada risiko publikasi otomatis pada slot berikutnya.
- Tindakan keselamatan yang diminta: hentikan proses LIVE dengan Ctrl+C. Sesudah proses berhenti, periksa `node src/cli.js autopilot --status`, `node src/cli.js queue`, `node src/cli.js permission status`, dan `git status -sb`. Jangan lanjutkan LIVE sebelum status job dipahami dan Permission Gate diaktifkan kembali. Jangan hapus file download/watermark atau data runtime sebelum pengguna memutuskan.
- Pengunduhan Saved Reel tidak membuktikan hak untuk repost. Permission Gate bypass hanya melewati pemeriksaan internal; bukan bukti persetujuan kreator.
- Tidak ada perubahan kode runtime pada sesi verifikasi Termux ini. Perintah LIVE dijalankan secara interaktif oleh pengguna, bukan oleh CI.

### Status pekerjaan berikutnya
- **Selesai:** fast-forward Termux ke `main` commit `94da76f`; npm, Node tests, TypeScript contract, embedded-host smoke test, dan Python tests lulus; Saved Reels read-only refresh berhasil.
- **Perlu konfirmasi runtime:** apakah LIVE Autopilot sudah dihentikan; periksa queue dan hasil akhir file watermark melalui perangkat. Jangan mengasumsikan tidak ada publikasi hanya karena bagian log terakhir tidak menampilkan `[PUBLISHED]`.
- **Tertunda — TLS fallback:** diagnosis CA bundle/waktu/perangkat/network untuk `CERT_HAS_EXPIRED`; jangan menonaktifkan TLS certificate verification.
- **Tertunda — API host aktual:** belum ada repository host aplikasi pengguna yang ditentukan; embedded-host contoh tetap hanya read-only.


## 27 Desember 2026 — Konfirmasi penghentian LIVE dan audit antrean

### Hasil terminal Termux setelah Ctrl+C
- Pengguna mengirimkan output `^C` dengan pesan `[STOP] Menyelesaikan langkah aktif. Antrean tersimpan.`; tiga proses pemeriksaan berikutnya (Autopilot status, queue, permission status) menyelesaikan `RUN END`. Ini mengonfirmasi proses LIVE interaktif yang sebelumnya berjalan telah dihentikan. Tidak ada bukti dari output ini bahwa publikasi dari langkah sebelumnya berhasil atau gagal.
- `autopilot --status` dan `queue` sama-sama menampilkan **19 pekerjaan aktif**: 1 `NEEDS_REVIEW` dan 18 `QUEUED`.
- Job `NEEDS_REVIEW` memiliki error HTTP 400 dari percobaan upload pada 25 Desember 2026. Status upload tetap ambigu; periksa profil Instagram secara manual sebelum mempertimbangkan retry. Jangan retry otomatis.
- Job lain tetap terjadwal pada 28 Desember 2026 sampai 3 Januari 2027, zona waktu Asia/Jakarta. Queue tidak dibatalkan atau diubah oleh perintah pemeriksaan.
- `permission status` masih menunjukkan **DISABLED — DEBUG BYPASS**, dengan 2 catatan izin: 1 revoked dan 1 approved. Catatan ini tidak membuktikan bahwa job antrean yang ada memiliki izin repost yang sesuai.
- `git status -sb` melaporkan `main...origin/main`; tiga backup lokal yang sebelumnya dicatat tetap untracked dan tidak dihapus:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`
- Tidak ada source code, antrean, media, session, atau konfigurasi lokal yang diubah dalam pemeriksaan ini.

### Tindakan keselamatan sebelum Autopilot dijalankan kembali
- Aktifkan Permission Gate dengan `node src/cli.js permission enable`.
- Tahan publikasi terjadwal dengan `node src/cli.js config set scheduler.enabled false`.
- Matikan jalur publikasi dan auto-upload sementara dengan `node src/cli.js config set publish.enabled false` dan `node src/cli.js config set download.uploadAfterDownload false`.
- Verifikasi nilai konfigurasi setelah perubahan. Ketiga switch konfigurasi tersebut bersifat lokal dan tidak menghapus/mengubah job maupun file media. Jangan jalankan Autopilot atau upload manual sampai setiap job diperiksa satu per satu dan izin publikasi terkonfirmasi.
- Job `NEEDS_REVIEW` tetap tidak boleh dicoba ulang sebelum status publikasinya diverifikasi pada profil Instagram.

### Status saat handoff
- **Selesai:** proses LIVE interaktif dihentikan; jumlah dan status queue berhasil dibaca; Gate DISABLED dan daftar izin tercatat; backup lokal tetap utuh.
- **Tertunda:** pengguna mengaktifkan Gate dan mematikan scheduler/publish switches, lalu mengirim output verifikasi konfigurasi dan queue.
- **Tertunda:** klasifikasikan 18 job QUEUED berdasarkan kepemilikan/izin sumber; putuskan secara eksplisit apakah akan dipertahankan atau ditolak. Reject job tidak menghapus file persiapannya.
- **Tertunda:** periksa status publikasi job NEEDS_REVIEW secara manual; jangan retry sebelum hasilnya jelas.


## 28 Desember 2026 13:19 WIB — Snapshot antrean lanjutan
- Pengguna menjalankan `node src/cli.js queue`; perintah selesai normal dan bersifat baca-saja.
- Antrean masih 19 pekerjaan aktif: 1 `NEEDS_REVIEW`, 18 pekerjaan terjadwal. Job `140effd7-8f3b-4ac9-94d9-f5d5359fd0fb` ditampilkan sebagai `MISSED→MOVE` karena slot 09:00 telah lewat; label ini adalah prediksi perilaku rescheduler saat Autopilot dijalankan, bukan bukti bahwa jadwal sudah dipindahkan.
- Pada snapshot 13:19 WIB, kapasitas 28 Desember tercatat 3/3: slot 09:00 expired, slot 12:00 dan 18:00 reserved. Worker LIVE sebelumnya telah dihentikan; tidak ada bukti bahwa worker baru dijalankan.
- `git status -sb`: `main...origin/main`, hanya tiga backup lokal yang telah dilindungi tercatat sebagai untracked. Tidak ada perubahan tracked.
- **Belum terverifikasi:** pengguna belum mengirim hasil `permission status` setelah pengaktifan kembali Gate atau nilai `scheduler.enabled`, `publish.enabled`, dan `download.uploadAfterDownload`. Jangan menganggap publikasi telah dinonaktifkan. Jangan jalankan Autopilot sebelum empat nilai tersebut diverifikasi.


## 28 Desember 2026 — Konfigurasi keselamatan Termux terverifikasi

### Perubahan konfigurasi runtime yang dilaporkan pengguna
- Pengguna berhasil menarik `main` secara fast-forward dari `94da76f` ke `f91f2ea`; hanya `PROJECT_STATE.md` berubah pada pull tersebut.
- `node src/cli.js permission enable` sukses. `permission status` mengonfirmasi Gate **ENABLED** dengan 2 catatan: 1 REVOKED dan 1 APPROVED.
- Empat nilai konfigurasi lokal dibaca kembali langsung dari `config/config.json` dan terkonfirmasi:
  - `permission.enabled=true`
  - `scheduler.enabled=false`
  - `publish.enabled=false`
  - `download.uploadAfterDownload=false`
- Tiga perintah `config set` masing-masing melaporkan pengaturan berhasil disimpan.
- `git status -sb` menunjukkan `main...origin/main`; tidak ada tracked modification. Tiga backup lokal tetap untracked dan wajib dipertahankan:
  - `config/config.json.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-autopilot-v2-20261216-073047`
  - `src/cli.js.backup-pipeline-20261216-043559`

### Kondisi antrean setelah pengamanan
- Pemeriksaan `node src/cli.js queue` tetap menunjukkan 19 pekerjaan aktif: 1 `NEEDS_REVIEW`, 18 pekerjaan `QUEUED`/tertunda.
- Job `46a9b9f4-5bb7-4987-a644-2f6a6afd5523` tetap `NEEDS_REVIEW` setelah HTTP 400 pada proses upload 25 Desember. Status publikasi di Instagram belum diketahui; wajib diperiksa manual di profil sebelum tindakan lanjutan. Jangan retry otomatis.
- Job `140effd7-8f3b-4ac9-94d9-f5d5359fd0fb` masih ditampilkan `MISSED→MOVE`; itu prediksi rescheduler saat Autopilot dijalankan, bukan bukti jadwal sudah dipindahkan.
- Queue tidak dibatalkan atau dihapus. Tidak ada bukti Autopilot LIVE dijalankan kembali pada pemeriksaan ini.
- Pengamanan konfigurasi telah diverifikasi, tetapi tidak mengubah atau membersihkan antrean. Jangan jalankan Autopilot, upload manual, atau retry sebelum setiap job ditinjau dan izin repost dari pemilik konten dipastikan.

### Status handoff
- **Selesai:** Permission Gate aktif; scheduler, publish, dan auto-upload dinonaktifkan; nilai konfigurasi dibaca ulang; Git status bersih dari tracked changes; backup dipertahankan.
- **Tertunda:** tinjau satu per satu 18 job terjadwal dan putuskan keep/reject secara eksplisit berdasarkan izin; jangan menganggap konten Saved Reels sebagai izin repost.
- **Tertunda:** periksa profil Instagram untuk memastikan hasil job `NEEDS_REVIEW`; jangan retry sebelum statusnya jelas.
- **Tertunda:** audit apakah ada file hasil unduhan/watermark yang belum selesai dari sesi LIVE sebelumnya; jangan hapus data lokal.


## 28 Desember 2026 15:05 WIB — Guard LIVE Control Center terverifikasi
- Pengguna membuka `npm start`, memilih Autopilot & Scheduler → menu 7, dan memasukkan konfirmasi `PUBLISH` dua kali.
- Kedua percobaan dihentikan oleh pesan `[MENU ERROR] scheduler.enabled=false. Aktifkan melalui config/config.json.`; Control Center kembali ke menu utama.
- Pemeriksaan kode `src/cli.js` di `main` mengonfirmasi menu 7 memanggil `runAutopilot(config, [])`. Fungsi `runAutopilot` memeriksa `config.scheduler.enabled !== true` dan melempar error sebelum parsing mode, refresh Permission Gate, worker antrean, discovery hashtag, atau Saved Reels watcher.
- Dengan demikian tidak ada iterasi Autopilot LIVE yang dimulai oleh dua percobaan tersebut. Output ini tidak menunjukkan ada perubahan queue atau publikasi baru; tidak ada perintah status queue tambahan pada sesi tersebut.
- Nilai konfigurasi yang telah diverifikasi sebelumnya tetap menjadi baseline: Permission Gate enabled, scheduler disabled, publish disabled, dan upload-after-download disabled. Jangan mengaktifkan scheduler atau publish untuk mengatasi pesan ini; guard adalah kondisi pengamanan yang disengaja.
- Terminal saat handoff kembali berada pada prompt pemilihan CONTROL CENTER. Pengguna dapat memilih `0` untuk keluar atau `8` pada submenu Autopilot untuk IDLE MODE yang tidak menjalankan scheduler, upload, discovery, maupun watcher.
- **Selesai:** perlindungan scheduler terhadap jalur Autopilot LIVE menu 7 terkonfirmasi dari output Termux dan urutan guard di source.
- **Tertunda:** tinjau 18 job queued berdasarkan izin per-Reel; periksa hasil publikasi job `NEEDS_REVIEW` pada profil Instagram sebelum mempertimbangkan retry.


## 28 Desember 2026 — Kontrol LIVE manual dan audit status keselamatan

### Implementasi
- Branch utama: `main`. Perubahan kontrol LIVE dibuat langsung pada repository GitHub.
- Commit implementasi CLI: `76eb7dfb0debe47364c4505d45536aaedb1456f5`.
- Modul kontrol baru: `src/autopilot-controls.js` (commit awal `ffd44d47abecf8e5153e1503296a0381aca1cc91`).
- Unit test baru: `tests/autopilot-controls.test.js`.
- `package.json` memperluas `npm run check` agar memeriksa sintaks modul kontrol baru.
- `README.md` dan panduan interaktif CLI diperbarui untuk menjelaskan kontrol manual, konfirmasi, dan perbedaan catatan keselamatan.

### Perilaku baru di npm start
- Jalur menu: `npm start` → `5. Autopilot & Scheduler` → `10. Kontrol setelan LIVE`.
- Panel status menampilkan empat switch: Permission Gate, `scheduler.enabled`, `publish.enabled`, dan `download.uploadAfterDownload`.
- Pengguna bisa mengaktifkan/menonaktifkan scheduler, publish, dan auto-upload satu per satu. Pengaktifan memerlukan Permission Gate ENABLED.
- Pengaktifan massal memerlukan Permission Gate ENABLED, konfirmasi `QUEUE REVIEWED`, lalu `ENABLE LIVE`. Konfirmasi ini adalah attestasi pengguna, bukan pemeriksaan otomatis semua izin/job.
- Penyimpanan konfigurasi tidak otomatis menjalankan worker. Mode LIVE tetap membutuhkan pemilihan mode dan ketikan `PUBLISH` secara terpisah.
- Penonaktifan seluruh switch LIVE dilakukan dengan konfirmasi `DISABLE LIVE`; Permission Gate tidak ikut dinonaktifkan.
- Ketika scheduler atau publish masih nonaktif, LIVE menampilkan `[AUTOPILOT BLOCKED — SAFETY CONFIG]`, mencatat percobaan lokal, lalu berhenti sebelum worker, discovery, Saved Reels watcher, atau request Instagram dimulai.

### Pemisahan dua jenis riwayat
- `data/autopilot-control-audit.jsonl` mencatat percobaan LIVE yang diblokir oleh konfigurasi lokal dan perubahan switch kontrol. File berada dalam direktori `data/` yang diabaikan Git.
- `data/instagram-account-safety.json` adalah status keselamatan akun lokal yang sudah ada sebelumnya. Panel kontrol sekarang menampilkan sinyal yang pernah dikenali classifier NEXORA, seperti rate limit, challenge/checkpoint, autentikasi, dan integritas session, termasuk status jeda.
- Riwayat guard lokal **bukan** deteksi Instagram. Sinyal Account Safety adalah bukti bahwa runtime NEXORA menerima respons/error yang cocok dengan classifier; itu juga bukan bukti formal bahwa Instagram memberi penalti atau menandai akun. Tidak adanya catatan lokal tidak menjamin akun tidak pernah dibatasi.
- Perbaikan pembacaan multi-baris JSONL selesai pada commit `12ecfd44467e5adee8c55c3f9aa675d8a08f23b6`.

### Verifikasi
- Kegagalan test awal pada pembacaan audit JSONL ditemukan di Node 20 dan 22 (1 dari 226 test). Parser newline diperbaiki.
- GitHub Actions CI run `52327289557` (#264), pada commit kode `10f5ca843c05c0c154b92f1fc1fdfed9278135c9): **semua job sukses**.
- Node 20: syntax check, TypeScript SDK consumer contract, external host integration, unit test (226/226), offline auth diagnostics, dan dependency audit sukses.
- Node 22: semua tahap yang sama sukses.
- Python auth pada Python 3.11, 3.12, dan 3.13: compile, offline unit tests, dan pip check sukses.
- Tidak ada Instagram discovery, download, upload, perubahan queue, atau perubahan `config/config.json` yang dijalankan dalam pengerjaan ini.
- Commit dokumentasi terbaru setelah CI: `2290f09995df9bcccdc14066846401277b143af7`. HEAD `main` setelah dokumentasi tersebut adalah commit ini.

### Status dan pekerjaan berikutnya
- **Selesai:** UX error guard LIVE; menu kontrol manual; audit lokal; panel pembeda guard lokal dan sinyal keselamatan akun; tests dan dokumentasi.
- **Tetap dinonaktifkan pada konfigurasi perangkat sampai pengguna mengubahnya secara manual:** nilai Termux yang terakhir diverifikasi sebelum pekerjaan ini adalah Permission Gate ENABLED, scheduler FALSE, publish FALSE, auto-upload FALSE. Source update tidak mengubah file lokal `config/config.json`.
- **Tertunda:** pengguna menarik `main` ke Termux, memeriksa status kontrol, dan meninjau setiap pekerjaan antrean serta status job NEEDS_REVIEW sebelum mengaktifkan kembali switch LIVE.
- Backup lokal pengguna yang pernah tercatat pada status Git Termux harus tetap dipertahankan; jangan hapus atau timpa.


## 29 Desember 2026 — Saved Reels Backfill dan Queue Backlog Drain

### Temuan runtime dari log Termux pengguna
- Pengguna secara eksplisit memilih Permission Gate → Nonaktifkan DEBUG BYPASS, lalu menjalankan Autopilot LIVE berkelanjutan pada 29 Desember 2026 sekitar 01:55 WIB.
- Akun/session yang tampil pada log adalah `@xarvionex`. Semua lima hashtag (#mechine, #robotic, #engine, #ai, #coding) mengembalikan nol item video valid dari Instagram Reels SERP.
- Public fallback mengalami `CERT_HAS_EXPIRED` dan `ECONNRESET` pada DuckDuckGo; Bing dan Google menghasilkan `NO_EXTRACTABLE_RESULTS`. Pencarian tidak menemukan URL Reel baru yang dapat dipakai.
- Pada siklus yang terlihat, Saved Reels ditunda sampai hashtag selesai. Log berakhir pada HEARTBEAT; tidak ada `[POSTING]` atau `[PUBLISHED]` di cuplikan yang diberikan. Karena log tidak lengkap, status seluruh kemungkinan upload di luar cuplikan tetap tidak diketahui.
- Lock lama PID 31275 dipindahkan otomatis oleh NEXORA ke `autopilot.lock.stale-1798484126501`. Jangan hapus file stale tersebut tanpa memverifikasi PID/proses dan isinya secara lokal.
- **Instruksi operasional:** hentikan LIVE yang masih berjalan dengan Ctrl+C sebelum menarik kode atau mengubah queue. DEBUG BYPASS tidak boleh digunakan untuk backfill atau backlog drain.

### Perubahan Saved Reels
- Watcher continuous sekarang memiliki jadwal polling independen dari hashtag scan. Kegagalan fallback hashtag tidak lagi menjadi syarat untuk melewati pemeriksaan Saved Reels.
- Baseline watcher awal tetap sengaja menganggap Reel lama sebagai daftar yang sudah diamati; perubahan ini tidak menjadikan simpanan lama otomatis sebagai item baru.
- Ditambahkan operasi manual `npm start` → `5. Autopilot & Scheduler` → `11. Backfill Saved Reels lama ke antrean`.
- Backfill membaca snapshot Saved Reels yang tersedia hingga `discovery.savedReels.limit`, memvalidasi metadata/deduplikasi/Permission Gate, mengunduh dan memberi watermark kandidat dengan izin eksplisit, lalu menyiapkan job queue. Operasi ini tidak menjalankan publisher.
- Backfill mewajibkan Permission Gate ENABLED, Saved Reels aktif, publish dan upload-after-download aktif, serta branding watermark. Snapshot yang tidak memiliki array `results` ditolak sebelum pemrosesan.

### Perubahan Queue Backlog Drain
- Ditambahkan operasi manual `npm start` → `5. Autopilot & Scheduler` → `12. Queue Backlog Drain LIVE`.
- Drain hanya memilih status `QUEUED`, mengabaikan `scheduledAt`/slot asal untuk pemrosesan manual, dan mengurutkan permintaan manual berdasarkan waktu permintaan lalu job terjadwal.
- Jeda minimum lima menit dihitung sejak sebuah upaya upload sebelumnya selesai, sebelum upload berikutnya dimulai. Throttle lokal ini tidak menjamin Instagram bebas menerapkan rate limit, challenge, atau checkpoint.
- Permission Gate dan `publish.enabled` harus aktif. Gate/publish diperiksa ulang dari file konfigurasi lokal sebelum setiap upload dan setelah cooldown. Mode ini tidak menerima DEBUG BYPASS.
- Job `PENDING_APPROVAL` dan `NEEDS_REVIEW` tidak termasuk drain. Job yang gagal/ambigu hingga masuk `NEEDS_REVIEW`, atau memicu Global Account Safety Guard, menghentikan batch agar upload berikutnya tidak diteruskan.
- Upload yang terkonfirmasi sukses melalui drain diberi `backlogDrained=true` dan timestamp `backlogDrainedAt`. Reservasi slot kalender asal dilepaskan dari perhitungan kapasitas/slot ke depan; tanggal/jam dan metadata jadwal asal tetap tersimpan pada job.
- Drain adalah operasi LIVE dan dapat memublikasikan lebih awal dari slot kalender. Pengguna harus meninjau seluruh job dan izin publikasi sebelum mengetik `DRAIN QUEUE`.

### File dan perubahan
- `src/instagram-queue-drain.js`: seleksi backlog dan kalkulasi cooldown.
- `src/instagram-autopilot-mode.js`: helper polling watcher independen.
- `src/instagram-scheduler.js`: validasi flag `backlogDrained` dan pelepasan slot asal untuk job backlog yang sudah published.
- `src/cli.js`: backfill, drain, watcher independen, menu 11/12, logging, recheck kontrol, dan stop saat hasil ambigu.
- `tests/instagram-queue-drain.test.js`, pembaruan `tests/instagram-autopilot-mode.test.js`, `tests/instagram-scheduler.test.js`.
- `package.json`: `npm run check` menyertakan sintaks queue-drain module.
- `README.md` diperbarui untuk menjelaskan perilaku, throttle, dan batas keselamatan.

### Verifikasi
- GitHub Actions CI run #283, run ID `52366204893`, pada commit dokumentasi `dd251285ec1890e4b22b7e65171bbcb4b0c28d70`: seluruh job sukses.
- Node 20 dan 22: syntax check, TypeScript SDK consumer contract, external host integration, unit tests (232/232 pada Node 20; tanpa kegagalan pada Node 22), offline auth diagnostics, dan dependency audit sukses.
- Python 3.11, 3.12, dan 3.13: compile, offline unit tests, dan pip check sukses.
- Setelah run tersebut, tambahan hardening terakhir pada `src/cli.js` (commit `453af86a135b6aa69fe00ecf27c2642d3390e310`) menambahkan validasi path konfigurasi sebelum recheck dan validasi bentuk array snapshot. Perubahan kecil terakhir ini belum memiliki run CI baru yang terasosiasi langsung; jangan menyebutnya sebagai bagian dari commit yang diuji oleh run #283.
- Tidak ada Instagram login, Saved Reels read, download, watermark, queue mutation, upload, atau pengubahan `config/config.json` yang dilakukan oleh CI atau implementasi GitHub ini.

### Status dan langkah berikutnya
- **Selesai:** watcher Saved Reels tidak lagi bergantung pada suksesnya hashtag scan; backfill manual; queue drain one-shot; throttle lima menit; kontrol Gate/publish sebelum setiap upload; stop pada status ambigu; pelepasan reservasi slot untuk job drain yang sukses; dokumentasi.
- **Wajib sebelum backfill:** pengguna menghentikan LIVE dan mengaktifkan Permission Gate melalui menu 6 → 2. Log terakhir menunjukkan Gate sengaja dinonaktifkan, jadi kondisi saat ini jangan diasumsikan aktif.
- **Wajib sebelum drain:** periksa queue terbaru, semua URL sumber/izin, file hasil edit, serta status job `NEEDS_REVIEW`. Jangan retry job yang hasil publikasinya ambigu sebelum diperiksa pada profil Instagram.
- **Tertunda:** setelah Git pull di Termux, jalankan `npm run check` dan `npm test`; jalankan menu 11 untuk menyiapkan Saved Reels lama tanpa upload; tinjau queue; jalankan menu 12 hanya setelah semua job QUEUED yang layak dipublikasikan sudah disetujui secara eksplisit.
- **Tertunda:** diagnosis sertifikat TLS untuk DuckDuckGo di Termux. Jangan menonaktifkan TLS certificate verification atau menggunakan DEBUG BYPASS untuk mengatasi error ini.
- Backup lokal pengguna dan semua media/session/queue runtime wajib dipertahankan. Jangan menjalankan `git clean`, menghapus file stale lock, atau menghapus media secara massal.


## 29 Desember 2026 — Perbaikan Autopilot PID lock untuk Termux/PRoot

### Diagnosis
- Perangkat melaporkan process.kill(5310, 0) menghasilkan EPERM, sementara /proc/5310 tidak ditemukan di Termux maupun Debian PRoot dan ps -A tidak menampilkan PID 5310.
- Sebelumnya acquireAutopilotLock() hanya menganggap ESRCH sebagai PID tidak aktif. Semua error lain, termasuk EPERM, menghentikan Autopilot tanpa memeriksa procfs atau daftar proses.
- Pemeriksaan EPERM tidak boleh otomatis dianggap PID mati; proses yang aktif tetapi tidak memiliki izin pemeriksaan tetap harus memblokir instance kedua.

### Perubahan implementasi
- Tambah src/autopilot-process.js dengan inspectProcessLiveness(pid).
- Alur pemeriksaan:
  - process.kill(pid, 0) berhasil → alive.
  - ESRCH → dead.
  - EPERM pada Linux/Android → validasi /proc/self/stat, /proc/<pid>/stat, lalu ps -A.
  - PID target yang terlihat pada procfs atau ps tetap alive.
  - PID dianggap dead hanya jika procfs aktif, target tidak ada (ENOENT), ps -A sukses, dan PID proses Node pemanggil sendiri terlihat di output ps.
  - Jika procfs/ps tidak tersedia atau hasil tidak lengkap, status unknown dan Autopilot tetap fail-closed.
- src/cli.js menggunakan hasil tiga status tersebut. Lock rusak/tidak valid tetap tidak disentuh.
- Sebelum memindahkan lock, isi file dibaca ulang dan dibandingkan untuk mencegah pemindahan lock yang berubah selama validasi.
- Lock stale dipindahkan ke nama karantina unik .stale-<timestamp>-<uuid>; file karantina tidak dihapus.
- package.json memasukkan modul baru ke npm run check.
- Tambah tests/autopilot-process.test.js untuk 10 skenario termasuk PID aktif, ESRCH, EPERM Termux, proses target yang masih terlihat, procfs tidak tersedia, ps gagal, dan PID tidak valid.

### Verifikasi
- Test terisolasi Node.js 22: 10/10 test lulus; node --check src/autopilot-process.js lulus.
- Belum ada hasil test penuh atau CI untuk commit implementasi ini saat catatan ini ditulis.
- Perubahan tidak mengubah Permission Gate, queue, watermark, kredensial, session Instagram, atau worker upload.
- Tidak ada Instagram login, download, maupun publikasi Instagram nyata yang dijalankan.

### Status berikutnya
- Selesai di source: fallback validasi PID berbasis procfs/ps, fail-closed untuk kondisi tidak pasti, karantina stale lock, test unit.
- Menunggu: GitHub Actions untuk commit perbaikan.
- Menunggu: pengguna melakukan fast-forward pull di Termux, menjalankan npm run check dan npm test, lalu menguji pembacaan PID lock dengan proses lokal tanpa menjalankan publikasi LIVE.
- File backup, media, session, queue, dan data lokal pengguna tidak diubah atau dihapus.


### Koreksi review sebelum CI
- Review pasca-push menemukan escape berlebih pada template literal di source CLI dan fixture test yang dibentuk pada commit awal 5074c1f.
- Kedua file dikoreksi pada commit lanjutan agar pesan lock dan newline JSON tetap valid JavaScript/runtime; commit awal tidak diperlakukan sebagai hasil terverifikasi.
- CI harus dinilai berdasarkan commit koreksi terbaru, bukan commit awal.


### Verifikasi final CI — 29 Desember 2026
- Commit implementasi yang diverifikasi: e5731aceee2d6427088c406517329d0b8bf15fab.
- GitHub Actions CI run #287 (`52466601011`) selesai dengan kesimpulan SUCCESS.
- Semua lima job berhasil: `test (20)`, `test (22)`, `python-auth (3.11)`, `python-auth (3.12)`, dan `python-auth (3.13)`.
- Pada job Node 20 dan Node 22, syntax check, TypeScript SDK consumer contract, external host integration, unit tests, offline authentication diagnostics, dan dependency audit selesai tanpa kegagalan.
- Perbaikan lock belum diuji langsung pada perangkat Termux/PRoot pengguna. Smoke test lokal tetap diperlukan setelah fast-forward pull.
- Tidak ada publikasi Instagram yang dijalankan oleh implementasi atau pengujian CI.


## 29 Desember 2026 — Integrasi missed backlog ke Autopilot LIVE utama (menu 7)

### Keputusan alur
- Menu 12 Queue Backlog Drain LIVE dipertahankan sebagai operasi manual satu-kali yang memproses seluruh job QUEUED, termasuk yang belum melewati slot asal.
- Menu 7 Autopilot LIVE berkelanjutan menjadi jalur utama yang otomatis memeriksa backlog terlewat sebelum discovery hashtag/Saved Reels pada fase awal setiap iterasi.
- Integrasi menu 7 tidak memproses seluruh queue secara membabi buta: hanya job rutin berstatus queued yang waktu saat ini sudah mencapai/melewati slotAt + windowMinutes.
- Job future, jadwal manual satu-kali (manualSchedule), pending_approval, dan needs_review dikecualikan. Job yang tidak lolos upload tetap mengikuti transisi retry/review yang sudah ada.
- Setiap upaya upload backlog berikutnya menunggu minimal lima menit setelah upaya sebelumnya selesai. Safety guard, pemeriksaan Permission Gate/publish lokal, dan penghentian batch saat hasil ambigu tetap berlaku.
- Job backlog yang sukses tetap diberi backlogDrained/backlogDrainedAt agar slot lama dilepas dan jejak jadwal asli dipertahankan.

### Implementasi
- src/instagram-queue-drain.js: tambah getMissedQueueDrainJobs(jobs, now, windowMinutes) untuk memilih hanya job rutin yang jendela slot asalnya sudah berakhir.
- src/cli.js: publisher mendukung drainMissedQueued; Autopilot continuous memanggilnya pada fase before-discovery, lalu menjalankan publisher jadwal normal. Reconciliation missed slots dipindahkan setelah fase backlog agar timestamp asli belum hilang saat seleksi.
- src/instagram-autopilot-mode.js: callback publikasi menerima fase before-discovery dan after-discovery, menjaga drain backlog hanya di awal iterasi dan worker jadwal tetap berjalan setelah discovery.
- Menu 7 dan README menjelaskan integrasi otomatis; menu 12 tidak dihapus dan tetap menjadi drain manual seluruh antrean.
- Tests mencakup batas akhir jendela slot, eksklusi future/manual/review/pending, validasi input, dan urutan fase Autopilot.

### Verifikasi
- Perubahan ini belum dipull atau diuji pada perangkat pengguna.
- Menunggu CI GitHub Actions pada commit implementasi.
- Tidak ada Instagram login, download, atau publikasi nyata yang dijalankan oleh pengujian perubahan ini.


### Koreksi review implementasi missed-backlog — 29 Desember 2026
- Review source setelah commit awal menemukan urutan kondisi publisher yang membuat cabang missed-only tertutup oleh kondisi drain manual. Diperbaiki: menu 12 tetap memilih semua job QUEUED; integrasi menu 7 hanya memilih getMissedQueueDrainJobs.
- Dokumentasi JSDoc fungsi cooldown juga dipindahkan agar melekat pada fungsi yang benar.
- Verifikasi akhir wajib menunggu CI untuk commit koreksi ini.


### Koreksi import missed-backlog — 29 Desember 2026
- Pemeriksaan final integrasi menemukan bahwa helper getMissedQueueDrainJobs belum ditambahkan pada daftar import src/cli.js. Import diperbaiki sebelum pengguna diminta pull.
- CI pada commit koreksi import menjadi acuan final; tidak ada publikasi Instagram yang dijalankan.


### Wiring regression tests dan status log menu 7 — 29 Desember 2026
- Tambah tests/instagram-autopilot-backlog-wiring.test.js untuk memastikan named import selector ada, menu 7 menjalankan missed-only drain sebelum discovery, menu 12 tetap drain semua QUEUED, dan backlog recovery mendahului slot reconciliation.
- Log MODE pada menu 7 kini menyatakan pemeriksaan backlog otomatis dan jeda 5 menit agar perilaku operasional terlihat jelas.


### Koreksi regresi wiring test — 29 Desember 2026
- Static regression test disesuaikan untuk memeriksa urutan runtime dalam scope runAutopilot: tidak boleh ada rekonsiliasi slot sebelum callback missed-backlog pertama. Definisi publisher berada lebih awal dalam file, sehingga perbandingan indeks global antarfungsi tidak valid.


### Koreksi test wiring — CI run #292
- CI #292 pada commit 738ee883 gagal hanya pada Unit tests Node 20/22. Penyebabnya adalah literal pencarian newline pada static test memiliki satu level escape berlebih sehingga batas fungsi runAutopilot tidak ditemukan.
- Test diperbaiki menjadi pencarian newline JavaScript yang benar; tiga job Python pada run tersebut sukses. Hasil final menunggu CI commit koreksi ini.


### Verifikasi final integrasi menu 7 — 29 Desember 2026
- Commit kode dan regression tests: c1532275c130bae307a9e786f27cca114392f48b.
- GitHub Actions CI run #294 (`52468497829`) selesai SUCCESS.
- Semua lima job berhasil: Node.js 20, Node.js 22, Python 3.11, Python 3.12, dan Python 3.13.
- Regression tests memeriksa selector expired-slot, batas akhir jendela slot, eksklusi job future/manual/review/pending, fase before-discovery/after-discovery, wiring import CLI, integrasi menu 7, dan pemisahan menu 12.
- Status selesai di source dan CI. Menunggu fast-forward pull serta smoke test pengguna pada perangkat Termux/PRoot. Jangan memilih LIVE sebelum pengguna memang siap melakukan publikasi nyata; uji source/queue melalui dry-run atau pemeriksaan status terlebih dahulu.
- Tidak ada Instagram login, download, atau publikasi nyata yang dijalankan oleh CI.


## 29 Desember 2026 — Permission Gate DISABLED: bypass mutlak untuk semua pemeriksaan Gate

### Keputusan aturan operasional (kontrak tetap)
- `permission.enabled=false` berarti Permission Gate nonaktif. Semua pemeriksaan yang dimiliki Permission Gate harus dilewati tanpa pengecualian pada jalur Autopilot LIVE, queue-only, scheduled publishing, dan Queue Backlog Drain.
- Saat Gate DISABLED, jangan menolak operasi, meminta pengguna mengaktifkan Gate, atau mensyaratkan izin per-Reel, evidence reference, reuse scope, maupun approval/konfirmasi antrean yang dikelola Permission Gate.
- Job `pending_approval` dilepas menjadi `queued` melalui owner override ketika Autopilot LIVE dimulai; bypass dicatat ke audit lokal.
- Saat `permission.enabled=true`, semua pemeriksaan Permission Gate wajib diberlakukan: record izin per-Reel yang valid, evidence reference, seluruh scope wajib, dan approval yang sah. Tidak ada bypass diam-diam.
- Status Gate dibaca ulang dari config lokal sebelum pekerjaan sensitif dan sesudah cooldown agar perubahan ON/OFF selama proses berjalan dihormati.

### Batas yang bukan bagian dari Permission Gate
- Toggle Gate hanya mengendalikan aturan izin/approval per-Reel. Toggle ini tidak menonaktifkan kontrol LIVE terpisah seperti `publish.enabled`.
- Validasi URL Instagram, integritas queue, validasi path/file/media, lock proses, penanganan hasil upload ambigu/duplikasi, cooldown, dan Global Account Safety Guard tetap berlaku.
- Dengan demikian, DISABLED meloloskan semua pemeriksaan Permission Gate, bukan mengubah data rusak atau file tidak valid menjadi media yang dapat diunggah.

### Implementasi pada branch
- Branch kerja: `fix/permission-gate-absolute-bypass-queue-drain`, dibuat dari `main` pada head `a60e191f617215b4ac94da5f35c9eca147d574a3`.
- `src/cli.js`: menghapus penolakan Queue Backlog Drain saat Gate DISABLED; menu 12 kini menjelaskan dua mode Gate; pemeriksaan sebelum upload hanya mensyaratkan `publish.enabled`; status Gate dibaca ulang setelah cooldown dan izin per-Reel dievaluasi ulang.
- `tests/instagram-autopilot-backlog-wiring.test.js`: menambah regression test untuk bypass DISABLED dan enforcement ENABLED.
- `tests/instagram-permission-toggle.integration.test.js`: menambah fixture integrasi Queue Backlog Drain saat Gate DISABLED. Fixture media sengaja tidak valid agar pengujian berhenti pada validasi media sebelum worker upload; tidak ada request/publikasi Instagram nyata.
- `README.md`: memperjelas kontrak Gate ON/OFF dan batas kontrol operasional terpisah.
- File backup, `.env`, session, media, dan data antrean pengguna tidak diubah atau dihapus.

### Status verifikasi
- Implementasi dan regression tests telah ditulis ke branch kerja.
- Menunggu pemeriksaan source final, GitHub Actions CI, dan verifikasi semua job.
- Belum dilakukan pengujian pada perangkat Termux/PRoot pengguna.
- Tidak ada login, download, maupun publikasi Instagram nyata yang dijalankan dalam perubahan ini.

### Pekerjaan berikutnya
1. Verifikasi syntax dan test wiring/integration melalui GitHub Actions.
2. Jika CI lulus, berikan perintah fast-forward pull branch kerja kepada pengguna.
3. Pengguna menjalankan `npm run check` dan `npm test` pada perangkat.
4. Uji status Gate ON/OFF dan jalur queue menggunakan fixture/dry-run terlebih dahulu; LIVE hanya bila pengguna sengaja mengonfirmasi publikasi nyata.

### Aturan mutlak proyek untuk seluruh pekerjaan berikutnya
1. Setiap pembaruan wajib menyebutkan dengan jelas apa saja yang terbaru dan berubah.
2. Setiap jawaban rekomendasi peningkatan proyek wajib menyertakan tepat lima saran peningkatan tingkat lanjut yang relevan dan profesional.
3. Sebelum mengubah kode, periksa branch aktif, commit terbaru, dan status Git; pertahankan backup dan data pengguna.
4. Setelah perubahan penting, perbarui bagian paling bawah `PROJECT_STATE.md` dengan branch, commit, file, fitur, test, status, masalah, dan langkah berikutnya.
5. Jangan mengklaim selesai sebelum hasil test/CI yang relevan terverifikasi; jangan menjalankan publikasi Instagram nyata saat pengujian tanpa instruksi eksplisit.
6. Kontrak Permission Gate tidak boleh diubah diam-diam: DISABLED melewati seluruh pemeriksaan yang dimiliki Permission Gate; ENABLED memberlakukan seluruh pemeriksaan izin secara ketat. Kontrol operasional di luar Permission Gate tetap terpisah.
7. Aturan tata kerja dan format rekomendasi di atas menjadi standar proyek untuk sesi berikutnya; perubahan terhadap standar ini harus dibahas terlebih dahulu dengan pengguna.


## 29 Desember 2026 — Finalisasi Permission Gate bypass Queue Backlog Drain

### Status GitHub
- Branch implementasi: `fix/permission-gate-absolute-bypass-queue-drain`.
- Base branch: `main` pada `a60e191f617215b4ac94da5f35c9eca147d574a3`.
- Pull request #22: merged ke `main` menggunakan squash.
- Commit merge/main terbaru saat finalisasi: `6bf7f3f6aef6dd7d552f6da5fa5175ab1ea3d628`.
- Branch utama yang menjadi target pull pengguna: `main`.

### Perubahan final
- Gate DISABLED tidak lagi memblokir menu 5 > 12 atau argumen `autopilot --queue-drain`.
- Semua pemeriksaan yang dimiliki Permission Gate dilewati saat Gate DISABLED: izin per-Reel, evidence reference, reuse scope, dan queue approval/confirmation.
- Job `pending_approval` dilepas menjadi `queued` oleh owner override ketika Autopilot LIVE dimulai; bypass dicatat ke audit lokal.
- Gate ENABLED tetap mewajibkan validasi izin per-Reel. Gate dibaca ulang setelah cooldown agar perubahan toggle saat proses berjalan diterapkan sebelum upload berikutnya.
- Pemeriksaan kelanjutan backlog hanya mewajibkan `publish.enabled=true` dan config lokal yang valid; status Gate bukan lagi syarat worker.
- Menu 12 menampilkan penjelasan sesuai status Gate, sehingga operator tahu apakah strict enforcement atau bypass sedang berlaku.

### File final yang berubah
- `src/cli.js`
- `tests/instagram-autopilot-backlog-wiring.test.js`
- `tests/instagram-permission-toggle.integration.test.js`
- `README.md`
- `PROJECT_STATE.md`

### Verifikasi
- GitHub Actions CI run #296 (`52470573508`) pada head PR `1b81ae47a413dbc79762156eadd12a6f844ce791` selesai SUCCESS.
- Semua lima job sukses: Node.js 20, Node.js 22, Python 3.11, Python 3.12, dan Python 3.13.
- Node 20/22 melewati syntax check, TypeScript SDK contract, embedded-host integration, unit tests, offline auth diagnostics, dan dependency audit.
- Python 3.11/3.12/3.13 melewati dependency install, compile, offline unit tests, dan `pip check`.
- Integration test Queue Backlog Drain menggunakan file media fixture yang sengaja tidak valid; worker berhenti pada validasi media sebelum upload. Tidak ada request atau publikasi Instagram nyata.
- GitHub Actions CI run #297 (`52470701687`) pada commit merge `6bf7f3f6aef6dd7d552f6da5fa5175ab1ea3d628` juga selesai SUCCESS setelah merge ke main; seluruh lima job Node.js 20/22 dan Python 3.11/3.12/3.13 berhasil. Dengan demikian kode yang sudah berada di main memiliki verifikasi CI pasca-merge.
- Pengujian perangkat Termux/PRoot pengguna masih menunggu pull dan test lokal.

### Langkah berikutnya
1. Pengguna melakukan fast-forward pull dari `origin main`.
2. Jalankan `npm run check` dan `npm test`.
3. Periksa `node src/cli.js permission status`.
4. Verifikasi menu 5 > 12 pada fixture/dry-run atau antrean aman terlebih dahulu; LIVE dapat memublikasikan konten nyata jika antrean berisi job valid.
5. Jangan hapus backup lokal, session, file media, atau data queue.

### Aturan mutlak proyek untuk sesi berikutnya
- Selalu jelaskan daftar perubahan terbaru pada setiap update.
- Selalu sertakan tepat lima saran peningkatan tingkat lanjut ketika memberikan rekomendasi peningkatan proyek.
- Selalu periksa branch, commit terbaru, dan status Git sebelum perubahan; jangan menghapus backup atau data pengguna tanpa persetujuan.
- Selalu perbarui bagian paling bawah `PROJECT_STATE.md` setelah perubahan penting, termasuk branch, commit, file, fitur, verifikasi, masalah, dan langkah berikutnya.
- Jangan menyatakan pekerjaan terverifikasi sebelum bukti test/CI tersedia; jangan melakukan publikasi Instagram nyata selama pengujian tanpa instruksi eksplisit.
- Permission Gate DISABLED wajib melewati seluruh pemeriksaan yang berasal dari Permission Gate tanpa meminta Gate diaktifkan kembali.
- Permission Gate ENABLED wajib menerapkan seluruh pemeriksaan izin secara ketat.
- Kontrol operasional di luar Permission Gate tetap berdiri sendiri dan tidak boleh disamarkan sebagai pemeriksaan Permission Gate.
- Aturan tata kerja dan rekomendasi ini menjadi standar proyek berikutnya; perubahan standar dibahas terlebih dahulu dengan pengguna.


## 29 Desember 2026 — Audit menyeluruh Permission Gate DISABLED di seluruh CLI

### Alasan lanjutan
- Review setelah merge Queue Backlog Drain menemukan beberapa jalur lain yang masih memperlakukan Gate DISABLED sebagai alasan menolak workflow.
- Kontrak diperluas agar konsisten pada semua jalur CLI yang memiliki pemeriksaan Permission Gate, bukan hanya menu 5 > 12.

### Aturan final yang diterapkan
- `permission.enabled=false` melewati semua pemeriksaan yang dimiliki Permission Gate pada Autopilot LIVE, queue-only, scheduled publishing, Queue Backlog Drain, Saved Reels Backfill, penambahan antrean, direct download dengan auto-upload, dan pengaktifan kontrol LIVE.
- Job baru yang dibuat melalui queue add langsung berstatus `queued` saat Gate DISABLED dan diberi metadata bypass serta audit lokal.
- Job lama `pending_approval` dilepas menjadi `queued` saat Autopilot LIVE dimulai ketika Gate DISABLED.
- Direct download yang meminta auto-upload tidak lagi ditolak hanya karena Permission Gate OFF; publikasi tetap mengikuti kontrol LIVE/publish yang terpisah.
- Saved Reels Backfill tidak lagi mewajibkan Gate ON. Pipeline memproses kandidat sesuai status Gate dan mencatat bypass.
- Kontrol scheduler, publish, dan auto-upload dapat diaktifkan saat Gate OFF; status Gate tetap tidak diubah oleh operasi kontrol.
- Saat Gate ENABLED, seluruh pemeriksaan izin per-Reel tetap ketat dan job tanpa izin valid ditahan ke `pending_approval`.

### Kontrol terpisah yang tetap berlaku
- `publish.enabled`, scheduler, dan `download.uploadAfterDownload` adalah kontrol LIVE tersendiri; Gate OFF tidak otomatis mengaktifkannya.
- Validasi URL, metadata, path, file, media, integritas queue, session, deduplikasi, lock, hasil upload ambigu, cooldown, dan Global Account Safety Guard tetap berlaku.
- Konfirmasi upload manual yang berdiri sendiri tetap berlaku sesuai konfigurasi. Bypass Permission Gate bukan penghapusan seluruh kontrol operasional CLI.

### File yang diubah pada branch
- `src/cli.js`: queue add langsung QUEUED saat bypass; hapus blok direct download auto-upload; izinkan Saved Reels Backfill; hapus syarat Gate dari menu LIVE control; selaraskan help/log untuk seluruh workflow.
- `src/autopilot-controls.js`: hapus ketergantungan aktivasi scheduler/publish/auto-upload terhadap Permission Gate.
- `tests/instagram-permission-toggle.integration.test.js`: uji job baru langsung QUEUED, pelepasan job legacy pending, Queue Backlog Drain Gate OFF, dan backfill yang tidak lagi ditolak oleh Gate.
- `tests/instagram-autopilot-backlog-wiring.test.js`: tambah regression coverage direct download, backfill, queue add, dan LIVE control.
- `tests/autopilot-controls.test.js`: ganti ekspektasi lama; aktivasi kontrol LIVE kini diperbolehkan saat Gate OFF dan tidak mengubah status Gate.
- `README.md`: dokumentasikan cakupan bypass global serta pemisahan kontrol operasional.
- `PROJECT_STATE.md`: catat keputusan dan status perubahan terbaru di bagian paling bawah.

### Status Git
- Branch kerja: `fix/permission-gate-global-off-bypass`.
- Base branch: `main` pada commit `c9bbe33e8cdfc216e02c1fd34ec3b48ed33691ae`.
- Commit implementasi dan test dibuat bertahap pada branch ini; belum di-merge.
- Perubahan Queue Backlog Drain sebelumnya sudah berada di main melalui PR #22; branch ini menutup sisa ketidakkonsistenan Gate OFF di jalur lain.

### Verifikasi dan langkah berikutnya
- Regression tests telah diperbarui; GitHub Actions CI masih menunggu.
- Belum ada test perangkat Termux/PRoot.
- Tidak ada request download Instagram, login, maupun publikasi nyata yang dijalankan oleh perubahan ini.
- Setelah CI lulus, merge ke main dan berikan fast-forward pull.
- Pengguna menjalankan `npm run check` dan `npm test`; jangan menghapus backup, session, media, atau queue lokal.

### Aturan mutlak Permission Gate
- DISABLED = semua pemeriksaan milik Permission Gate dilewati di seluruh workflow CLI. Jangan meminta pengguna mengaktifkan Gate untuk melewati aturan Gate.
- ENABLED = seluruh pemeriksaan izin per-Reel dan approval milik Gate wajib diberlakukan secara ketat.
- Kontrol operasional yang bukan bagian dari Permission Gate tetap terpisah dan tidak boleh digunakan sebagai alasan untuk mengaktifkan Gate.


## 29 Desember 2026 — Verifikasi final bypass Permission Gate global

### Status Git dan merge
- PR #23 `fix: make Permission Gate OFF bypass global across CLI` telah merged ke `main`.
- Commit merge/main kode: `e90e14b335fb4a6ba01207b27aa1e94ec65213e6`.
- Branch utama untuk pengguna: `main`.
- PR #22 sebelumnya tetap menjadi perubahan Queue Backlog Drain yang sudah terintegrasi; PR #23 melengkapi bypass pada seluruh workflow CLI.

### Cakupan final yang terverifikasi di source
- Gate DISABLED melewati pemeriksaan izin per-Reel, evidence, reuse scope, approval/konfirmasi antrean, dan seluruh blokir workflow yang dimiliki Permission Gate.
- Queue add langsung membuat job QUEUED saat Gate OFF.
- Legacy pending_approval dilepas menjadi QUEUED ketika Autopilot LIVE berjalan dengan Gate OFF.
- Queue Backlog Drain, direct download auto-upload, Saved Reels Backfill, dan pengaktifan scheduler/publish/auto-upload tidak lagi mensyaratkan Gate ON.
- Gate ENABLED tetap menjalankan pemeriksaan izin secara ketat.
- Kontrol di luar Gate tetap berlaku: publish.enabled, konfigurasi auto-upload, validasi URL/path/file/media, queue integrity, session, lock, hasil upload ambigu, cooldown, dan Global Account Safety Guard.

### File final perubahan PR #23
- `src/cli.js`
- `src/autopilot-controls.js`
- `tests/autopilot-controls.test.js`
- `tests/instagram-autopilot-backlog-wiring.test.js`
- `tests/instagram-permission-toggle.integration.test.js`
- `README.md`
- `PROJECT_STATE.md`

### Hasil CI
- PR CI run #300 (`52471563560`) pada head `e0b37de792a11b9df5437efc282d220d0fa37d76`: SUCCESS, seluruh lima job lulus.
- Post-merge main CI run #301 (`52471673722`) pada merge commit `e90e14b335fb4a6ba01207b27aa1e94ec65213e6`: SUCCESS, seluruh lima job lulus.
- Node.js 20 dan 22: syntax check, TypeScript SDK consumer contract, embedded-host integration, unit tests, offline authentication diagnostics, dan dependency audit lulus.
- Python 3.11, 3.12, dan 3.13: dependency install, compile, offline unit tests, dan `pip check` lulus.
- Integration fixture tidak menjalankan Instagram download atau upload nyata; file media yang dipakai sengaja tidak valid agar worker berhenti sebelum publikasi.
- Verifikasi perangkat Termux/PRoot pengguna masih menunggu fast-forward pull dan test lokal.

### Langkah pengguna
1. Jalankan `git status -sb` dan pastikan backup lokal tetap ada.
2. Fast-forward pull dari `origin main`.
3. Jalankan `npm run check` dan `npm test`.
4. Periksa `node src/cli.js permission status`.
5. Pastikan Gate DISABLED/ENABLED menghasilkan perilaku sesuai kontrak sebelum mengaktifkan workflow LIVE. LIVE dapat memublikasikan postingan sungguhan.

### Aturan mutlak final
- Permission Gate DISABLED berarti seluruh pemeriksaan milik Permission Gate dilewati di semua workflow CLI. Jangan pernah meminta Gate diaktifkan untuk melewati pemeriksaan Gate.
- Permission Gate ENABLED berarti seluruh pemeriksaan izin per-Reel, evidence, scope, dan approval milik Gate diberlakukan secara ketat.
- Gate OFF tidak otomatis mengaktifkan kontrol LIVE lain; `publish.enabled`, scheduler, auto-upload, validasi media, dan Global Account Safety Guard tetap berdiri sendiri.
- Setiap pembaruan wajib menjelaskan apa saja yang terbaru.
- Setiap rekomendasi peningkatan proyek wajib menyertakan tepat lima saran peningkatan tingkat lanjut.
- Sebelum mengubah kode, periksa branch, commit terbaru, dan Git status; jangan menghapus backup atau data pengguna tanpa persetujuan.
- Setelah perubahan penting, perbarui bagian paling bawah `PROJECT_STATE.md` dengan perubahan, file, commit, verifikasi, status, dan langkah berikutnya.
- Jangan menyatakan pekerjaan selesai sebelum hasil test/CI terverifikasi. Jangan menjalankan publikasi Instagram nyata dalam pengujian tanpa instruksi eksplisit.
- Standar tata kerja dan rekomendasi ini menjadi acuan sesi proyek berikutnya; perubahan terhadap standar harus dibahas dahulu dengan pengguna.


## 29 Desember 2026 — Daily Capped Catch-up Recovery (merged ke main)

### Keputusan permanen
- Missed Schedule Recovery memproses job rutin `QUEUED` yang telah melewati jendela slot asli; job masa depan, `pending_approval`, `needs_review`, dan jadwal manual satu-kali tetap dikecualikan.
- Batas publikasi global adalah maksimal 5 percobaan publikasi per hari kalender pada `scheduler.timeZone` (default `Asia/Jakarta`). Kuota ini mencakup backlog, jadwal reguler, manual queue drain, dan direct download auto-upload agar batas tidak dapat dihindari lewat jalur lain.
- Backlog pertama dapat langsung dicoba; setiap percobaan berikutnya menunggu minimal 5 menit sejak percobaan sebelumnya selesai. Percobaan gagal atau ambigu tetap memakai satu kuota secara konservatif.
- Ketika kuota habis, worker berhenti dan job tersisa tetap di antrean. Kuota reset pada tengah malam zona waktu konfigurasi.
- Ledger kuota disimpan di `data/daily-publishing-ledger.json`; ledger rusak/tidak dapat dibaca menyebabkan publikasi ditahan (fail closed).

### Implementasi yang terintegrasi
- `src/instagram-publishing-quota.js`: ledger persisten, reservasi kuota sebelum request Instagram, perhitungan tanggal zona waktu, validasi dan fail-closed.
- `src/instagram-upload.js`: enforce kuota pada satu titik upload sehingga semua workflow upload ikut dibatasi.
- `src/cli.js`: worker antrean memeriksa kuota sebelum setiap job dan menghentikan batch tanpa mengubah job tersisa ketika kuota habis.
- `config/config.example.json`: menambahkan `scheduler.dailyPublishLimit: 5`.
- `tests/instagram-publishing-quota.test.js`: uji persistensi, batas lima, reset tengah malam Asia/Jakarta, ledger rusak, dan validasi.
- `package.json`: syntax check memasukkan modul kuota baru.
- `README.md`: mendokumentasikan kebijakan dan perilaku recovery.

### Status Git dan verifikasi
- Branch kerja: `feat/daily-capped-backlog-recovery`.
- Base: `main` pada `59404e706355216b45ad2566438a3655a12a149e`.
- PR #24 telah merged ke `main`; merge commit: `9bb37cf3f78557a06cff83bc2685d3fb805cfadd`.
- PR CI run #52480824132: seluruh 5 job SUCCESS. Node.js 20/22 syntax, TypeScript contract, embedded-host integration, unit tests, offline auth diagnostics, dependency audit; Python 3.11/3.12/3.13 compile, offline tests, dan pip check.
- Post-merge main CI run #52480913699 sedang queued saat catatan ini diperbarui; status akhir masih harus diperiksa.
- Checkout Termux pengguna saat audit: `main`, sinkron dengan `origin/main`, hanya memiliki tiga backup lokal untracked; ketiganya tidak disentuh.
- Tidak ada login, download, atau publikasi Instagram nyata yang dijalankan.


## 29 Desember 2026 — Backlog Migration, Publication Reconciliation, dan H-3 Content Preparation (candidate)

### Keputusan implementasi
- Backlog lama dimigrasikan dari slot asal paling awal pada `slotHistory` ke metadata persisten `backlogOriginalSlotKey`, `backlogOriginalSlotAt`, dan `backlogRecoveryStatus=pending`. Migrasi tidak menghapus job, file media, backup, atau riwayat.
- Worker backlog memilih berdasarkan slot asal immutable, bukan hanya `slotAt` terkini. FIFO memakai timestamp jadwal asal. Job manual satu-kali, `pending_approval`, dan `needs_review` tetap tidak masuk batch otomatis.
- Jeda lima menit setelah setiap percobaan backlog disimpan pada job berikutnya melalui `backlogNextAttemptAt`, sehingga restart terminal tidak menghilangkan cooldown. Job yang berhasil ditandai `published`, `backlogDrained=true`, dan backlog slot dibebaskan untuk penggunaan berikutnya.
- Publication reconciliation membandingkan URL job dengan `history.data.uploaded`. Riwayat yang mengonfirmasi URL akan mengubah job menjadi `published`; job yang sudah berstatus published memulihkan URL yang hilang dari history. Status `uploading`/`needs_review` tanpa bukti konfirmasi tetap ditahan untuk pemeriksaan manual; tidak ada asumsi sukses dari HTTP error.
- Continuous Autopilot menjalankan satu siklus persiapan per slot pada H-3. Default slot 09:00/12:00/18:00 menghasilkan jendela persiapan 06:00/09:00/15:00 di `scheduler.timeZone`. Jika terminal aktif setelah H-3 tetapi sebelum slot mulai, siklus yang belum selesai dikejar sekali. Setelah slot mulai, persiapan untuk slot tersebut tidak dijalankan.
- Satu siklus H-3 mencari hashtag/Reels, memeriksa Saved Reels jika fitur Saved Reels aktif, memproses metadata/relevansi/Permission Gate, download dan watermark, lalu membuat maksimal satu job pada slot target. Tidak ada upload sebelum waktu slot. Slot tanpa kandidat tetap kosong.
- Status persiapan disimpan pada `scheduler.preparationStateFile` (default `data/preparation-cycles.json`). Status `running` dapat dilanjutkan setelah restart; status terminal tidak diulang pada slot yang sama.
- Global publishing cap tetap 5 percobaan per hari; cooldown backlog, Global Account Safety Guard, permission bypass contract, serta validasi media dan queue integrity tetap berlaku.

### Implementasi kandidat
- `src/instagram-backlog-recovery.js`: deteksi slot asal dari `slotHistory` dan migrasi idempotent untuk backlog lama.
- `src/instagram-queue-reconciliation.js`: penyelarasan queue dengan upload history lokal, termasuk menahan hasil ambigu.
- `src/instagram-preparation-scheduler.js`: penghitungan H-3 timezone-aware, persistence record per slot, resume siklus yang terputus.
- `src/instagram-queue-drain.js`: seleksi backlog berdasar slot asal dan persisted cooldown.
- `src/instagram-scheduler.js`: queue validator untuk metadata baru dan pengecualian backlog dari reschedule reguler.
- `src/cli.js`: startup/loop reconciliation + migration, target slot assignment, H-3 prep orchestration, saved reels toggle respect, persisted cooldown, dan label backlog pada status queue.
- `config/config.example.json`: `scheduler.prepareLeadMinutes=180`, `scheduler.preparationStateFile=./data/preparation-cycles.json`.
- Tests baru: `tests/instagram-backlog-recovery.test.js`, `tests/instagram-queue-reconciliation.test.js`, `tests/instagram-preparation-scheduler.test.js`; regression updates pada queue-drain, scheduler, dan Autopilot wiring.
- `README.md`: dokumentasi pipeline H-3, migrasi backlog, dan reconciliation.

### Status Git dan verifikasi
- Branch kandidat: `feat/backlog-reconcile-preslot-prep`.
- Base branch `main`: `298147d97716c2aaf36366c8cbecb7ee97a12ce4`.
- Candidate HEAD saat catatan: `c0c815b8f0c8b7470f20d681a26efd28f39fef88`; 30 commit ahead, 0 behind; belum dibuat PR/merge.
- GitHub Actions dan test belum dijalankan untuk kandidat ini. Seluruh status fitur adalah candidate/under verification, bukan verified.
- Tidak ada Instagram login, search, download, watermark processing terhadap konten live, atau publikasi nyata yang dijalankan oleh proses implementasi ini.
- Pemeriksaan Git lokal Termux terbaru tidak tersedia dalam sesi ini. Jangan mengasumsikan checkout pengguna sudah berada pada branch/commit kandidat.

### Pemeriksaan sebelum merge
- Jalankan `npm run check`, `npm test`, CI Node.js 20/22 dan Python 3.11/3.12/3.13.
- Periksa migration dan reconciliation fixtures; khususnya job `needs_review` ambiguous harus tetap tertahan, bukan dipaksa published.
- Pastikan H-3 tidak mengeksekusi upload; publikasi hanya oleh scheduler setelah target slot jatuh tempo dan semua guard lulus.
- Jangan menjalankan menu 7 LIVE atau menu 12 dalam tes integrasi.
- Setelah CI lulus, tinjau PR dan merge; kemudian pengguna menjalankan fast-forward pull, check, dan test pada Termux tanpa menyentuh tiga file backup lokal.


## 29 Desember 2026 — Finalisasi PR #25: Backlog Migration, Publication Reconciliation, H-3 Preparation

### Status final Git
- PR #25 `feat: recover legacy backlog and prepare content three hours before slots` telah merged ke `main`.
- Branch implementasi: `feat/backlog-reconcile-preslot-prep`.
- PR head yang diverifikasi: `db2cc8a963873ee0ce6a225278f0c178b598bed8`.
- Merge commit/main: `eaf7b3370e9846c66fa1366c8e940bc6724442d2`.
- Base sebelum perubahan: `298147d97716c2aaf36366c8cbecb7ee97a12ce4`.

### Hasil CI final PR #25
- Seluruh 5 job SUCCESS: Node.js 20 dan 22; Python 3.11, 3.12, dan 3.13.
- Node 20/22: syntax check, TypeScript SDK consumer contract, embedded-host integration, unit tests, offline authentication diagnostics, dependency audit.
- Python 3.11/3.12/3.13: dependency install, compile, offline unit tests, dan pip check.
- Unit suite kandidat menjalankan 279 test; setelah koreksi regex slot-history, seluruhnya lulus.
- Tidak ada Instagram login, discovery, download, watermark processing terhadap akun live, atau upload nyata dalam CI.

### Perilaku final terintegrasi
- Legacy backlog QUEUED dimigrasikan dari timestamp slot paling awal di `slotHistory`; identitas slot asal disimpan dalam `backlogOriginalSlotKey` dan `backlogOriginalSlotAt`.
- Backlog worker memilih dengan FIFO slot asal, bukan slot baru hasil reschedule lama. Backlog tidak lagi dipindahkan diam-diam ke tanggal depan oleh `rescheduleMissedJobs`.
- Cooldown lima menit setelah setiap percobaan backlog ditulis pada job berikutnya melalui `backlogNextAttemptAt`, sehingga restart terminal tidak menghilangkan jeda.
- Reconciliation membandingkan queue dan `history.data.uploaded`. Riwayat URL yang mengonfirmasi upload menandai job published; catatan queue published memulihkan URL history yang hilang. Status ambiguous tanpa bukti tetap needs_review/uploading dan tidak di-retry otomatis.
- Continuous Autopilot menjalankan persiapan per slot pada H-3 sesuai timezone: default 06:00 untuk 09:00, 09:00 untuk 12:00, 15:00 untuk 18:00.
- Siklus persiapan menjalankan discovery hashtag/Reels, Saved Reels bila diaktifkan, metadata/relevansi/Permission Gate, download, watermark, lalu menempatkan maksimal satu job pada slot target. H-3 preparation tidak memanggil publisher; upload menunggu waktu slot dan tetap tunduk pada seluruh guard.
- Jika terminal mulai setelah waktu H-3 tetapi sebelum slot dimulai, siklus yang belum selesai dapat dikejar. Setelah slot mulai, siklus untuk slot tersebut tidak dijalankan.
- State persiapan disimpan di `data/preparation-cycles.json` secara default. Siklus running dapat dilanjutkan setelah restart; siklus terminal tidak diproses ulang untuk slot sama.
- Daily publishing cap lima dan cooldown backlog lima menit tetap menjadi kontrol global. Konfigurasi baru: `scheduler.prepareLeadMinutes=180`, `scheduler.preparationStateFile=./data/preparation-cycles.json`.

### File utama yang berubah
- Baru: `src/instagram-backlog-recovery.js`, `src/instagram-queue-reconciliation.js`, `src/instagram-preparation-scheduler.js`.
- Diubah: `src/cli.js`, `src/instagram-queue-drain.js`, `src/instagram-scheduler.js`, `config/config.example.json`, `package.json`, `README.md`.
- Tes baru/diubah mencakup migrasi slot-history, FIFO/cooldown backlog, queue-history reconciliation, H-3 scheduling/resume, validasi metadata, dan CLI wiring.

### Langkah Termux
- Checkout lokal belum diverifikasi sesudah merge. Jangan asumsikan terminal pengguna sudah pada merge commit.
- Jalankan `git status -sb`, `git fetch origin`, pastikan branch `main` dan periksa tiga backup lokal tetap ada sebelum `git pull --ff-only origin main`.
- Jalankan `npm run check` dan `npm test` sebelum Autopilot LIVE.
- Jangan hapus/memindahkan backup, queue, session, media, atau `config/config.json`. Template baru tidak otomatis menimpa konfigurasi lokal; nilai H-3 default 180 menit digunakan bila key baru belum ada.
- Pertama kali setelah pull, gunakan menu status/queue read-only dan cek `data/preparation-cycles.json` serta `data/daily-publishing-ledger.json` sebelum mengaktifkan LIVE. Menu 7 LIVE dapat memublikasikan konten ketika slot due; H-3 preparation sendiri tidak mengunggah.
