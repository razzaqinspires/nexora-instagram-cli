# Nexora Instagram CLI — pemilihan modul dan provider

Tanggal pemeriksaan dokumentasi: 12 Desember 2026.

Dokumen ini mencatat alasan pemilihan provider, apa yang digunakan pada rilis 1.20.0, dan batas yang tidak dapat dihilangkan oleh pergantian library. Status "utama" berarti provider yang dipilih di dalam Nexora setelah mempertimbangkan kematangan, cakupan fitur, dan kesesuaian arsitektur ini; bukan jaminan stabilitas Instagram.

## Matriks pemilihan

| Kapabilitas | Provider utama pada 1.20.0 | Alternatif / pembanding | Keputusan |
|---|---|---|---|
| Login dan session | `instagrapi` 3.2.26, Python 3.11+ | `instagram-private-api` 1.46.1 (legacy opsional); `igflare` 0.1.0 | Pilih `instagrapi` untuk adapter terpadu karena CAA/Bloks menjadi alur login bawaannya dan sudah memiliki test suite Nexora. SDK Node dikeluarkan dari dependency utama pada v1.19.0 karena rantai dependensinya rentan; hanya dipasang terpisah untuk pemulihan kompatibilitas lama. `igflare` tetap kandidat riset terpisah. |
| Search profil | `instagrapi.search_users()` memakai session | Search publik DDG/Bing/Google | Pencarian akun terautentikasi digunakan saat username dicari. Hasil keyword publik tidak dianggap sebagai indeks FYP resmi. |
| Search keyword / Reel | DuckDuckGo → Bing → Google (Node fetch, lalu curl transport fallback) | Link pencarian langsung Instagram/Google | Parser HTML berisiko berubah dan dapat diblokir. Ketika semua provider gagal, CLI menunjukkan URL pencarian manual; tidak mengklaim hasil lengkap. |
| Download publikasi dengan session | `instagrapi` media helpers | `yt-dlp`, `gallery-dl` | Jalur terautentikasi memakai satu session CAA. Pemilihan helper: carousel/album, Reel/clip, video feed, atau foto. |
| Download publik | `yt-dlp` (upstream release `2026.12.06`) | `gallery-dl` (`1.32.19`) | `yt-dlp` menjadi urutan pertama untuk video/Reels; `gallery-dl` tetap menjadi fallback/opsi untuk publikasi foto dan album. Versi executable mengikuti instalasi pengguna, sehingga doctor harus memeriksa versi di mesin runtime. |
| Fallback Reel API | Adapter HTTPS `reel-api` (opsional, nonaktif default) | [ig-vid-downloader](https://github.com/sahaniajit410/ig-vid-downloader-) | Hanya untuk URL Reel publik. Endpoint mengembalikan direct media URL; file diunduh Nexora dan diteruskan ke pipeline watermark/publish yang sudah ada. Tidak memakai session/cookie dan tidak mendukung konten privat. |
| Upload feed dan Reel | `instagrapi.video_upload()` / `clip_upload()` | Meta Instagram Graph API | Jalur ini mengintegrasikan akun/session yang sudah ada. Upload melalui private API tetap rentan perubahan endpoint dan dapat meminta verifikasi. Untuk operasi bisnis stabil, Graph API resmi lebih baik bila semua syarat akun, aplikasi, izin, dan URL media publik terpenuhi. |
| Video processing | FFmpeg + ffprobe | Pipeline transcode lain | Dipertahankan: tool matang untuk probe codec/durasi, transcode H.264/AAC, cover frame, dan watermark. |
| Queue dan scheduler | Implementasi lokal Node.js | Job queue eksternal | Dipertahankan sebagai modul domain sendiri karena sudah memiliki persistensi, zonasi Asia/Jakarta, slot, lock, validasi queue, dan penanganan status publikasi ambigu. |

## Alasan detail

### Login / session: `instagrapi`

Nexora mem-pin `instagrapi==3.2.26` dan mengharuskan Python 3.11 atau lebih baru. Dokumentasi rilis 3.x memindahkan alur default ke CAA/Bloks. Session disimpan pada `auth_ig/instagrapi-settings.json`. Mulai v1.18.0, operasi profil, media, caption, dan upload memuat session ini melalui adapter Python yang dipanggil Node.js.

`instagram-private-api@1.46.1` tidak lagi menjadi dependency utama sejak v1.19.0. SDK ini memiliki rantai dependency lama (request, request-promise, form-data, image-size, qs, tough-cookie, dan uuid) yang memunculkan temuan audit kritis/tinggi. Modul Node legacy sekarang dimuat secara opsional dan hanya berfungsi bila SDK dipasang terpisah. State Node tidak diubah menjadi settings `instagrapi`, dan sebaliknya.

`igflare` adalah kandidat TypeScript untuk pengujian mendatang. Walaupun dokumentasinya menjelaskan CAA, versi awal 0.1.0 belum dipilih sebagai provider produksi Nexora. Perbandingan ini tidak menyatakan bahwa satu library dapat menjamin login berhasil: Instagram dapat mengubah protokol, menolak permintaan, atau meminta tindakan manual.

### Download

Untuk URL Reel publik, `reel-api` dapat ditambahkan sebagai fallback setelah `yt-dlp` dan `gallery-dl`. Implementasi hanya memanggil endpoint HTTPS yang dikonfigurasi, memvalidasi response, direct media URL, redirect, tipe konten, dan ukuran streaming, lalu menghapus file parsial bila proses gagal. Provider ini dimatikan secara default karena mengirim URL publik ke layanan eksternal. Tidak ada session atau cookie yang diteruskan. Repository sumber menyediakan kode deployment; Nexora tidak mengasumsikan adanya instance pihak ketiga yang aktif. Isi endpoint menggunakan deployment Vercel yang Anda kendalikan.

Jika session valid tersedia, Nexora memakai helper autentikasi dari `instagrapi`. `media_type` dan `product_type` menentukan helper yang dipakai. Download konten privat ditolak secara default; konfigurasi `safety.allowPrivateContent` harus diubah secara sadar dan akun login harus memang memiliki akses.

Jika jalur session gagal atau tidak tersedia, `yt-dlp` dan `gallery-dl` hanya mencoba media yang dapat diakses. Keduanya bukan API resmi Instagram dan extractor dapat rusak ketika struktur atau aturan akses berubah. Tidak ada proxy rotation, cookie scraping, atau mekanisme untuk melewati checkpoint.

### Upload

Konfigurasi `publish.mediaType` menerima `feed` atau `reel`. Video diperiksa melalui ffprobe; file yang belum sesuai dapat dikonversi melalui FFmpeg. Publishing diteruskan ke `video_upload()` untuk feed atau `clip_upload()` untuk Reel.

Upload adalah aksi nyata. Jika proses berhenti setelah permintaan publikasi dimulai, queue harus masuk ke status review dan pengguna harus memeriksa profil Instagram sebelum retry agar tidak membuat posting duplikat. Nexora tidak menjanjikan bahwa session valid untuk `account_info()` otomatis menjamin hak upload atau penerimaan video.

Meta Instagram Graph API merupakan pilihan resmi jangka panjang untuk akun profesional dan aplikasi yang memiliki permission yang tepat. Alur publishing Graph API memerlukan video yang dapat diakses melalui URL publik dan tahapan container/publishing; ini berbeda dari upload file lokal langsung. Belum diaktifkan sebagai provider default karena kredensial Meta App, izin, serta public media hosting adalah konfigurasi akun/proyek yang tidak ada di ZIP ini.

## Pemeriksaan dan perintah

```bash
npm ci
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r python/requirements.txt
npm run check
npm test
python -m unittest discover -s python/tests -v
node src/cli.js doctor
node src/cli.js auth verify --provider python
```

`doctor` memeriksa executable eksternal serta runtime dan dependency Python. `auth verify` melakukan pemeriksaan akun melalui `account_info()` tanpa password login baru. Jangan menjalankan login berulang ketika menerima challenge atau rate-limit; selesaikan challenge melalui aplikasi/situs Instagram resmi.

## Dokumentasi upstream yang diperiksa

- [instagrapi on PyPI](https://pypi.org/project/instagrapi/) — versi, Python requirement, dan dependency.
- [instagrapi login migration guide](https://github.com/subzeroid/instagrapi/blob/master/docs/usage-guide/login-migration.md) — migrasi CAA dan penggunaan settings tersimpan.
- [instagrapi media guide](https://github.com/subzeroid/instagrapi/blob/master/docs/usage-guide/media.md) — media info, download, dan upload.
- [instagrapi user guide](https://github.com/subzeroid/instagrapi/blob/master/docs/usage-guide/user.md) — pencarian akun.
- [yt-dlp releases](https://github.com/yt-dlp/yt-dlp/releases) — extractor dan rilis binary.
- [gallery-dl releases](https://github.com/mikf/gallery-dl/releases) — dukungan situs dan album.
- [igflare repository](https://github.com/MatheusOliveira-dev/igflare) — kandidat adapter TypeScript CAA.
- [Meta Instagram API — Reels Publishing](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api) — referensi resmi publishing Reels.

Rujukan upstream ini harus dicek ulang sebelum kenaikan versi dependency; tidak ada library privat yang dapat menjamin kompatibilitas jangka panjang terhadap perubahan Instagram.
