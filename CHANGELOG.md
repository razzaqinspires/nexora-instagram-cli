# Release v1.20.1

- Mengosongkan endpoint Reel API default; pengguna harus mengisi URL deployment Vercel yang mereka tinjau dan kendalikan.
- Memigrasikan endpoint placeholder/assumed dari v1.20.0 menjadi kosong dan menonaktifkan adapter lama sampai endpoint sah diisi, tanpa menimpa endpoint kustom.
- Memperjelas README dan pemilihan modul bahwa repository upstream menyediakan kode API, bukan jaminan layanan hosting bersama.

# Release v1.20.0

- Menambahkan fallback opsional `reel-api` untuk download URL Reel Instagram publik menggunakan pola API dari sahaniajit410/ig-vid-downloader-.
- Memisahkan adapter HTTP dari engine session CAA; tidak mengirim password, cookie, atau session Instagram ke endpoint eksternal.
- Mengunduh direct media URL secara streaming dengan batas ukuran, timeout, pemeriksaan HTTPS, redirect terbatas, dan penghapusan file parsial saat gagal.
- Mempertahankan pipeline Nexora setelah download: watermark, caption, auto-upload, serta cleanup tetap ditangani modul yang sudah ada.
- Menambahkan migrasi config v1.20.0 tanpa menimpa pengaturan lokal, regression tests, dokumentasi, dan pemeriksaan CLI.

# Release v1.19.0

- Menghapus instagram-private-api@1.46.1 dari dependency utama karena rantai dependensinya membawa kerentanan kritis/tinggi pada form-data, image-size, dan paket transitive lain.
- Memangkas package-lock.json ke dependency yang masih terjangkau dari htmlparser2 dan dotenv; mengganti Cheerio/CSS selector engine dengan traversal DOM htmlparser2 untuk menghapus temuan moderate css-what/css-select. Tidak menggunakan npm audit fix --force atau downgrade SDK breaking.
- Mengubah pemuatan Node legacy menjadi dynamic/optional import. CLI, status session, dan diagnosis offline tetap dapat berjalan tanpa SDK tersebut.
- Menjaga Python CAA / instagrapi==3.2.26 sebagai jalur autentikasi yang didukung dan default.
- Menonaktifkan jalur fallback Node yang tidak terjangkau pada mode auto; kegagalan Python tidak lagi meminta password kedua atau berpindah diam-diam ke SDK legacy.
- Memperbarui doctor, bantuan CLI, README, dan panduan upgrade agar status SDK legacy dijelaskan sebagai opsional.
- Menambahkan regression test untuk memastikan diagnosis tetap berjalan tanpa SDK Node legacy.
- Session Python lokal tidak dihapus, dibaca, atau dimigrasikan oleh perubahan ini. Session Node lama tetap terpisah dan membutuhkan SDK opsional untuk operasi server-side.

