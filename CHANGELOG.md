# Release v1.18.0

- Menyatukan operasi Instagram terautentikasi pada satu provider Python CAA (`instagrapi`): login, verifikasi, pencarian akun, download media, pengambilan caption, upload feed/Reels, dan logout.
- Menambahkan adapter Node-to-Python dengan structured result, timeout, pembatasan output, dan perlindungan status publikasi ambigu.
- Memperbaiki helper `commandExists` yang sebelumnya dipanggil tanpa definisi.
- Menambahkan fallback pencarian publik DuckDuckGo → Bing → Google, transport curl ketika Node fetch gagal, dan hasil tautan langsung ketika mesin pencari tidak dapat diakses atau markup berubah.
- Menambahkan prompt interaktif untuk target kosong; target baru disimpan ke config lokal.
- Menambahkan validasi media type dan timeout publikasi; menyamakan versi manifest, lockfile, serta config template.
- Menyamakan discovery autopilot dengan pilihan mesin pencari DDG/Bing/Google dan filter hasil Reel.
- Memperhalus status publikasi ambigu menggunakan marker yang hanya dicetak tepat sebelum request upload; kegagalan setup lokal tidak lagi otomatis menahan retry.
- Menambahkan panduan upgrade v1.17.x yang mempertahankan konfigurasi dan session pribadi.
- Menambahkan tes operasi Python dengan fake client dan kontrak adapter Node tanpa request Instagram live.
- Login dan publikasi live tetap memerlukan pemeriksaan akun pengguna; challenge, 2FA, rate-limit, dan status upload ambigu tidak dilewati atau di-retry otomatis.

# Release v1.17.0

- Memperbaiki `auth status` agar melaporkan kedua session store (Node dan Python), bukan menganggap session Python tidak ada ketika file Node belum tersedia.
- Membuat `auth verify` memilih provider berdasarkan registry aktif; tambah `--provider node|python` untuk pemilihan eksplisit dan cegah tebakan bila dua session ada tanpa metadata provider.
- Menambahkan `auth login --provider auto|node|python`; provider yang dipilih eksplisit tidak diam-diam berganti ke provider lain.
- Menambahkan parser argumen provider dan username dengan unit test.
- Memperbarui petunjuk impor session WB selfbot Node (`ig.state.serialize()`) versus settings Python `instagrapi`; kedua format tidak dicampur.
- Memperluas README dengan instalasi, diagnosa, login, verifikasi, impor session, perintah menu, search, download, dan upload.
- Login live tetap harus diuji pada perangkat pengguna; perubahan ini memperbaiki routing dan observabilitas session, bukan mengklaim protokol login Instagram sudah diterima.

# Release v1.15.1

- Menambahkan `auth python-import` untuk mengimpor settings/session hasil login `instagrapi` ke penyimpanan CAA Python secara lokal.
- Memvalidasi struktur `uuids`, `device_settings`, dan `authorization_data.sessionid`; file Node `instagram-private-api` ditolak agar dua format tidak tertukar.
- Impor memakai atomic write dan permission owner-only, menolak symlink, tidak menghubungi Instagram, tidak menampilkan nilai session, dan tidak menimpa session lama tanpa opsi `--replace`.
- Verifikasi server dipisah ke `auth verify`, yang tetap hanya memanggil `account_info()` dan tidak menjalankan password login.
- Menambahkan tes Python offline untuk impor, penolakan format Node, perlindungan overwrite, dan symlink.
- Tidak mengubah alur login CAA atau mengklaim login live berhasil; hasil verifikasi bergantung pada session yang masih aktif.

# Release v1.15.0

- Menjadikan autentikasi Python berbasis instagrapi CAA/Bloks sebagai jalur default untuk `auth login`; jalur Node lama tetap tersedia lewat `auth node-login`.
- Menambahkan `auth verify` untuk memeriksa session CAA tersimpan tanpa memanggil `login()`, tanpa mengirim password, dan tanpa mencoba login ulang jika session ditolak.
- Menambahkan opsi opt-in `--migrate-app-profile` untuk memperbarui app version, version code, dan Bloks hash pada session lama sambil mempertahankan identitas perangkat.
- Memisahkan status session Python dan Node pada `auth status`; format session tetap tidak dicampur.
- Menambahkan tes offline untuk verifikasi sesi, migrasi profil eksplisit, dan pemeriksaan identitas sebelum menyimpan pembaruan.
- Login live tetap memerlukan pengujian manual pada perangkat dan akun pengguna; CI tidak menyimpan kredensial Instagram.

# Release v1.14.1

- Memperketat pemeriksaan symlink pada seluruh komponen jalur sesi Python, termasuk direktori induk sebelum dan sesudah pembuatan folder.
- Menambahkan tes regresi untuk direktori sesi yang diarahkan melalui symlink; penulisan dan pembacaan sesi harus ditolak sebelum membuat file.
- Tidak mengubah alur login, versi SDK, maupun format sesi.

# Release v1.14.0

- Menambahkan engine autentikasi Python terisolasi berbasis instagrapi==3.2.26 dengan CAA/Bloks sebagai jalur login default.
- Menambahkan perintah auth python-login, auth python-status, dan auth python-diagnose; proses Python dipanggil tanpa shell dan password tidak pernah dikirim sebagai argumen proses.
- Menyimpan session Python pada auth_ig/instagrapi-settings.json, terpisah dari session instagram-private-api agar format tidak tercampur.
- Penyimpanan session Python memakai atomic replace, permission owner-only, dan penolakan symlink.
- Menambahkan ringkasan error berbasis allow-list; pesan exception mentah, response body, cookie, token, password, dan kode verifikasi tidak dicetak.
- Menambahkan pengujian Python offline serta CI pada Python 3.11, 3.12, dan 3.13.
- Tidak menjalankan login otomatis setelah gagal, tidak mengulang request saat rate-limit, dan tidak mengubah engine Node yang sudah ada.
- Login live belum diverifikasi dari CI; pengguna harus menjalankan satu percobaan pada terminal lokal.

# Release v1.13.7

- Memperluas diagnostik autentikasi untuk menelusuri rantai `Error.cause` hingga tiga lapisan pembungkus.
- Mengambil status HTTP, endpoint API, error type, kelas exception, dan kode transport dari field yang diizinkan.
- Menambahkan kode jaringan aman seperti `ECONNRESET` ke ringkasan diagnostik.
- Tidak mencetak pesan mentah, URL arbitrer, header, response body, cookie, token, atau challenge payload.
- Tidak mengubah endpoint/protokol login dan tidak menambahkan retry otomatis.
- Menambahkan dua unit test untuk error berantai dan redaksi data.

# Release v1.13.6

- Menambahkan `auth diagnose` untuk memeriksa runtime Node.js, versi dependency, identitas aplikasi Android yang tertanam pada SDK, endpoint login, dan keberadaan file session.
- Menambahkan `auth diagnose --probe` untuk menguji satu request launcher/sync tanpa username/password dan tanpa penulisan session.
- Memisahkan hasil launcher/password-key bootstrap dari hasil login akun agar keduanya tidak disamakan.
- Menyaring diagnostik error: hanya status HTTP, endpoint, kelas error, dan error type yang aman ditampilkan; response body serta data autentikasi tidak dicetak.
- Menambahkan diagnosis eksplisit untuk SDK lama yang mengirim app version `222.0.0.13.114` dan memakai endpoint login legacy.
- Menambahkan tiga unit test untuk probe, redaksi data, dan penjelasan app-version rejection.
- Login live belum diverifikasi; CI akan menguji sintaks dan seluruh unit test pada Node.js 20 serta 22.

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
