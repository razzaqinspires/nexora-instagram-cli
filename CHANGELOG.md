# Release v1.13.5

- Memisahkan template konfigurasi bawaan (`config/config.example.json`) dari konfigurasi pengguna (`config/config.json`).
- Membuat konfigurasi lokal otomatis pada first launch tanpa menimpa preferensi yang sudah ada.
- Mengabaikan konfigurasi runtime dengan Git agar pull berikutnya tidak mengganti pengaturan lokal.
- Menolak file konfigurasi dan template yang berupa symlink.
- Menambahkan empat unit test untuk setup pertama, preservasi file, symlink, dan validasi path.

# Release v1.13.4

- Memperbaiki bug versi konfigurasi: `config.app.version` sekarang mengikuti versi paket dan tidak lagi dipaksa kembali ke `1.13.1`.
- Username Instagram hasil login/impor tidak lagi ditulis otomatis ke `config/config.json` yang dilacak Git.
- Memperketat `.gitignore` untuk session, cookie, token npm, private key, dan data runtime.
- Menambahkan GitHub Actions CI untuk Node.js 20 dan 22, mencakup pemeriksaan sintaks dan unit test.
- Menambahkan lima pengujian versi/migrasi. Verifikasi lokal: `npm run check` sukses dan `npm test` lulus 71/71.

# Release v1.13.3

- Menambahkan launcher password-key bootstrap sebelum `account.login()` ketika key belum tersedia.
- Memvalidasi password-encryption key ID dan public key sebelum password diteruskan ke proses login.
- Gagal secara aman sebelum login ketika bootstrap tidak memberikan kedua key, untuk menghindari fallback endpoint QE lama.
- Menambahkan pengujian urutan bootstrap, cached key, fail-closed, dan key dari response headers.

# Release v1.13.2

- Menggunakan alur login langsung `generateDevice(username)` lalu `account.login(username, password)`.
- Tidak memanggil `simulate.preLoginFlow()` atau `simulate.postLoginFlow()` pada login baru.
- Mempertahankan pemulihan session, validasi identitas, penyimpanan session privat, dan dukungan 2FA.
- Menambahkan diagnosis untuk penolakan versi aplikasi Instagram tanpa retry otomatis atau fingerprint spoofing.
- Mem-pin `instagram-private-api` ke versi `1.46.1`.
