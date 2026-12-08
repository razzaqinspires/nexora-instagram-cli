# Upgrade Nexora Instagram CLI ke v1.18.0

Panduan ini mempertahankan konfigurasi dan session lokal saat mengganti source v1.17.x.

## 1. Cadangkan data lokal

Dari direktori proyek lama, jalankan:

```bash
mkdir -p ../nexora-instagram-cli-backup
cp -a config/config.json ../nexora-instagram-cli-backup/ 2>/dev/null || true
cp -a auth_ig ../nexora-instagram-cli-backup/ 2>/dev/null || true
cp -a .env ../nexora-instagram-cli-backup/ 2>/dev/null || true
cp -a data downloads ../nexora-instagram-cli-backup/ 2>/dev/null || true
```

Jangan mengirim file session, cookie, `.env`, atau isi autentikasi ke chat. Arsip v1.18.0 sengaja tidak memuat data tersebut.

## 2. Pasang source baru

Ekstrak ZIP v1.18.0 ke direktori baru. Jangan menimpa folder backup. Dari direktori source yang baru:

```bash
npm ci
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r python/requirements.txt
```

Di Windows PowerShell, aktifkan environment dengan `.venv\Scripts\Activate.ps1`.

## 3. Pulihkan data lokal

Salin kembali file konfigurasi, session Python, `.env`, antrean, riwayat, dan hasil download yang memang ingin dipertahankan. Path session utama tetap:

```text
auth_ig/instagrapi-settings.json
```

Session Node lama `auth_ig/session.json` tidak otomatis dikonversi menjadi session Python. Jika hanya session Node yang tersedia, lakukan autentikasi Python baru atau impor file settings `instagrapi` yang valid.

## 4. Verifikasi instalasi

```bash
npm run check
npm test
python -m unittest discover -s python/tests -v
node src/cli.js doctor
node src/cli.js auth verify --provider python
```

`doctor` memeriksa executable eksternal serta runtime dan dependency Python. `auth verify` melakukan pemeriksaan akun melalui `account_info()` tanpa password login baru. Bila mendapat checkpoint, challenge, atau rate-limit, hentikan percobaan dan selesaikan verifikasi melalui aplikasi/situs Instagram resmi.

## 5. Jalankan CLI

```bash
npm start
```

Menu 4 memvalidasi session Python yang tersedia. Menu 1 mencari hasil publik menggunakan DDG/Bing/Google dan fallback tautan. Menu 2 mengunduh URL. Menu 3 menjalankan target dari konfigurasi atau meminta target melalui prompt jika masih kosong. Menu 9 mengunggah file lokal melalui session Python.

Sebelum memakai auto-upload atau autopilot, ubah `publish.enabled`, `download.uploadAfterDownload`, serta konfigurasi hak penggunaan konten dengan sadar. Autopilot menjalankan proses lokal; terminal dan internet harus aktif pada waktu slot.
