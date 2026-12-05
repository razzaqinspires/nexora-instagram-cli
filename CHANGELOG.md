# Release v1.13.2

- Login baru diselaraskan dengan `selfbot.zip`: `generateDevice(username)` lalu `account.login(username, password)` secara langsung.
- Menghapus pemanggilan `simulate.preLoginFlow()` dan `simulate.postLoginFlow()` dari login baru.
- Mempertahankan pemulihan session, validasi identitas, penyimpanan session privat, serta dukungan 2FA.
- Memastikan username hasil login cocok dengan username yang diminta sebelum session ditulis.
- Menambahkan pesan diagnosis khusus untuk penolakan `Your version of Instagram is out of date`; tidak melakukan retry otomatis atau fingerprint spoofing.
- Mem-pin `instagram-private-api` ke 1.46.1, versi yang tercatat pada package-lock selfbot.zip.
- Menambahkan pengujian direct login, penanganan versi klien, dan validasi identitas.
