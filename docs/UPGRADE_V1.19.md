# Upgrade Nexora Instagram CLI ke v1.19.0

Rilis ini menghapus SDK Node legacy dan Cheerio CSS-selector dependency chain dari dependency utama. Parsing HTML pencarian memakai htmlparser2. Python CAA (instagrapi 3.2.26) tetap menjadi provider autentikasi yang didukung. File session dan konfigurasi runtime pengguna tidak dihapus oleh git pull atau npm ci.

## 1. Perbarui source

Dari direktori repository:

```bash
git pull --ff-only origin main
npm ci
```

Jangan gunakan npm audit fix --force. Perubahan v1.19.0 menghapus dependency legacy beserta paket transitive yang tidak lagi dibutuhkan, bukan menurunkan versi SDK ke rilis breaking.

## 2. Pertahankan session Python

Session Python utama tetap berada di:

```text
auth_ig/instagrapi-settings.json
```

Rilis ini tidak membaca isi, menghapus, menyalin, atau mengubah session tersebut. Permission owner-only yang sudah ada tetap dipertahankan. Jangan commit atau membagikan file session, cookie, token, atau .env.

## 3. Instalasi Python

Aktifkan virtual environment proyek jika sudah ada, kemudian pastikan dependency terpasang:

```bash
python -m pip install -r python/requirements.txt
python -m pip check
```

## 4. Verifikasi

```bash
npm run check
npm test
node src/cli.js doctor
node src/cli.js auth python-diagnose
node src/cli.js auth python-status
node src/cli.js auth status --local
```

Perintah tersebut tidak menjalankan login baru. Untuk memvalidasi session terhadap Instagram, jalankan satu kali:

```bash
node src/cli.js auth verify --provider python
```

Jika Instagram meminta challenge atau membatasi permintaan, hentikan percobaan dan selesaikan pemeriksaan melalui aplikasi/situs Instagram resmi.

## 5. Perubahan kompatibilitas Node legacy

instagram-private-api tidak lagi dipasang oleh npm ci. Perintah auth node-login, auth login --provider node, dan auth import untuk format state Node lama memerlukan SDK tersebut dipasang secara terpisah. Jalur ini tidak direkomendasikan dan tidak termasuk dalam instalasi standar.

File session Node lama tidak otomatis dihapus. Session tersebut tidak kompatibel dengan Python CAA. Gunakan auth python-import hanya untuk file settings instagrapi yang memang berasal dari engine Python; jangan mencampur format session.

## 6. Audit dependency

```bash
npm audit
```

Rilis ini menghapus rantai dependency Node legacy yang memunculkan temuan audit sebelumnya. Jika audit masih melaporkan kerentanan, evaluasi paket yang disebutkan sebelum melakukan upgrade atau override.
