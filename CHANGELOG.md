## Unreleased — Spectrum terminal logging

- Added a built-in ANSI true-color terminal formatter with a restrained spectrum gradient for tagged CLI output.
- Added run IDs, command summaries with sensitive-argument masking, Python child-process lifecycle logs, and final duration/exit status.
- Added tests for no-color mode, true-color output, terminal-control sanitization, and command redaction.
- Ocarliz integration streams NEXORA stdout/stderr in real time with run correlation and keeps the output available for the command response.
- No Instagram publishing, download, or live API operation is part of this logging update.

# Release v1.19.0

- Menghapus instagram-private-api@1.46.1 dari dependency utama karena rantai dependensinya membawa kerentanan kritis/tinggi pada form-data, image-size, dan paket transitive lain.
- Memangkas package-lock.json ke dependency yang masih terjangkau dari htmlparser2 dan dotenv; mengganti Cheerio/CSS selector engine dengan traversal DOM htmlparser2 untuk menghapus temuan moderate css-what/css-select. Tidak menggunakan npm audit fix --force atau downgrade SDK breaking.
- Mengubah pemuatan Node legacy menjadi dynamic/optional import. CLI, status session, dan diagnosis offline tetap dapat berjalan tanpa SDK tersebut.
- Menjaga Python CAA / instagrapi==3.2.26 sebagai jalur autentikasi yang didukung dan default.
- Menonaktifkan jalur fallback Node yang tidak terjangkau pada mode auto; kegagalan Python tidak lagi meminta password kedua atau berpindah diam-diam ke SDK legacy.
- Memperbarui doctor, bantuan CLI, README, dan panduan upgrade agar status SDK legacy dijelaskan sebagai opsional.
- Menambahkan regression test untuk memastikan diagnosis tetap berjalan tanpa SDK Node legacy.
- Session Python lokal tidak dihapus, dibaca, atau dimigrasikan oleh perubahan ini. Session Node lama tetap terpisah dan membutuhkan SDK opsional untuk operasi server-side.

