# Nexora Instagram CLI v1.23.0

> Release update: Python CAA (instagrapi 3.2.26) is the supported authentication and session provider. The obsolete Node SDK and the vulnerable Cheerio CSS-selector dependency chain have been removed from the main dependency tree. Search result parsing now uses htmlparser2 DOM traversal. Legacy Node session commands remain optional compatibility paths only.

## Embedded NEXORA Bridge — integrasi ke aplikasi Node.js lain

NEXORA dapat dipakai sebagai engine yang ditanam di dalam aplikasi Node.js host. Aplikasi host tetap menjadi satu-satunya server HTTP/WhatsApp/worker utama. Import bridge tidak membuka Control Center, tidak menjalankan `npm start`, dan tidak membuat listener HTTP NEXORA kedua.

### 1. Tambahkan NEXORA ke repository aplikasi host

Disarankan memakai Git submodule agar versi NEXORA tercatat di repository host dan dapat dipulihkan ketika developer lain melakukan clone:

```bash
git submodule add https://github.com/razzaqinspires/nexora-instagram-cli.git vendor/nexora-instagram-cli
git submodule update --init --recursive
npm install ./vendor/nexora-instagram-cli
```

Untuk clone repository host pada komputer lain:

```bash
git clone --recurse-submodules <URL_REPOSITORY_HOST>
cd <FOLDER_REPOSITORY_HOST>
npm install
```

### 2. Import satu gerbang

Entry point package adalah `src/bridge.js`. Import dari package name setelah langkah install di atas: Deklarasi tipe TypeScript tersedia otomatis melalui `src/bridge.d.ts` dan field `types` pada `package.json`.

```js
import { createNexoraBridge } from 'nexora-instagram-cli';

export const nexora = createNexoraBridge({
  configPath: 'config/config.json',
  logger: (line, context) => {
    // Ganti dengan logger milik aplikasi host.
    console.info('[NEXORA]', context.runId, line);
  }
});
```

Atau tanpa package alias, import file langsung dari folder vendor:

```js
import { createNexoraBridge } from './vendor/nexora-instagram-cli/src/bridge.js';
```

### Verifikasi integrasi package dari sisi host

Repository ini menyediakan fixture TypeScript yang mengimpor kedua entry publik (`nexora-instagram-cli` dan `nexora-instagram-cli/bridge`) dengan strict type checking:

```bash
npm run check:types
npm test
```

`npm run check:types` menggunakan TypeScript 5.9.3 secara pinned melalui `npx`. Unit test juga membuat proyek host sementara di luar direktori repository, memasang symlink lokal pada `node_modules/nexora-instagram-cli`, lalu memverifikasi kedua entry dapat diimpor dari working directory host yang terpisah. Tes ini tidak menghubungi Instagram dan tidak melakukan publikasi.

### 3. Panggil kemampuan NEXORA dari handler aplikasi host

```js
// Contoh potongan route. Gunakan app/server yang sudah dimiliki host.
app.post('/api/instagram/search', async (req, res, next) => {
  try {
    const result = await nexora.search(req.body.query, { type: 'reel' });
    res.json({ ok: result.ok, results: result.data, logs: result.logs });
  } catch (error) {
    next(error);
  }
});

app.get('/api/instagram/queue/ready', async (req, res, next) => {
  try {
    const result = await nexora.queue.ready();
    res.json({ ok: result.ok, jobs: result.data, logs: result.logs });
  } catch (error) {
    next(error);
  }
});
```

Metode programmatic yang tersedia:

- `nexora.execute(command, args, options)` atau `nexora.run(...)`: dispatcher untuk command NEXORA non-interaktif.
- `nexora.search(query, { type })`: pencarian mengembalikan data ke host; tidak memunculkan prompt pilih-hasil.
- `nexora.auth.status()`, `verify()`, `diagnose()`, `pythonStatus()`, `pythonDiagnose()`. `pythonLogin({ username, twoFactor, loadEnvFile })` tersedia untuk setup non-interaktif dengan secret environment; gunakan `IG_USERNAME`, `IG_PASSWORD`, dan `IG_VERIFICATION_CODE` bila 2FA aktif. Jangan masukkan password atau kode 2FA ke argumen command.
- `nexora.permission.status()`, `enable()`, `approve()`, `revoke()`; `approve(url, { evidence, approvedBy, allowPermissionGrant: true })` memerlukan attestasi dan persetujuan eksplisit host; `disable()` memerlukan `allowPermissionBypass: true`.
- `nexora.queue.ready()`, `status()`, `add()`, `approve()`, `reject()`, `uploadNow()`.
- `nexora.media.download()` dan `upload()`.
- `nexora.autopilot.status()`, `dryRunOnce()`, `liveOnce()`, `queueOnce()`.
- `nexora.savedReels.refresh()` membaca snapshot Saved Reels tanpa memasukkannya ke queue atau mengunduh media.
- `nexora.config.show()` dan `config.set()`; perubahan setting yang memengaruhi publikasi memerlukan konfirmasi khusus.
- `nexora.doctor()` dan `nexora.help()`.

Setiap hasil command berbentuk object dengan `ok`, `command`, `exitCode`, `runId`, `durationMs`, `data`, dan `logs`. Error dari engine dilempar sebagai `NexoraBridgeError` yang menyertakan `command` dan log yang sudah terkumpul.

### 4. Publikasi tetap memerlukan persetujuan eksplisit

Embedded mode menolak command yang dapat membuat jadwal atau memublikasikan konten secara default. Contoh:

```js
// Hanya setelah aplikasi host memperoleh konfirmasi eksplisit dari pengguna:
await nexora.queue.uploadNow(fullJobUuid, { confirmPublish: true });
await nexora.autopilot.liveOnce({ confirmPublish: true });

// Download default hanya menyimpan media; tidak meng-upload.
await nexora.media.download(reelUrl);
```

Jangan meneruskan `confirmPublish: true` hanya karena request API diterima. Hubungkan flag tersebut dengan otorisasi aplikasi host dan aksi konfirmasi pengguna. Permission Gate, pemeriksaan media, deduplikasi, scheduler lock, dan Instagram Session Mutex tetap berjalan. Bypass Permission Gate juga memerlukan opsi eksplisit dan tetap dicatat ke audit lokal. Endpoint aplikasi host wajib menerapkan autentikasi dan otorisasi sendiri; bridge bukan middleware keamanan HTTP. Lindungi terutama `permission.approve`, `permission.disable`, `queue.approve`, `queue.uploadNow`, dan seluruh operasi upload.

### 5. Batas runtime dan penyimpanan

- Bridge memanggil command handler secara langsung di proses Node.js yang sama. Pemanggilan diserialisasi agar konfigurasi, logger, dan state command bersama tidak saling menimpa.
- Bridge tidak membuat server HTTP, tidak menjalankan interactive Control Center, dan tidak mendukung worker Autopilot kontinu. Untuk jadwal berkala, gunakan scheduler aplikasi host untuk memanggil operasi one-shot.
- Operasi autentikasi/media Python tetap dapat menjalankan child process Python singkat karena adapter `instagrapi` saat ini berbasis Python. Child process itu bukan server kedua dan tidak memerlukan `npm start`.
- Config, data queue, audit Permission Gate, session, dan hasil download secara default berada di dalam checkout NEXORA (`config/`, `data/`, `auth_ig/`, `downloads/`). Folder runtime tersebut diabaikan Git; jangan memasukkan session atau `.env` ke repository host.
- Dependencies Node NEXORA dipasang sebagai dependency lokal melalui `npm install ./vendor/nexora-instagram-cli`. Instal dependencies Python dari `vendor/nexora-instagram-cli/python/requirements.txt` dan sediakan `yt-dlp`, `ffmpeg`, serta `ffprobe` pada PATH jika workflow membutuhkannya. Atur `NEXORA_PYTHON` bila host memakai virtual environment sendiri.
- Proses login awal pada embedded mode tidak membuka prompt TTY. Sediakan secret `IG_USERNAME`, `IG_PASSWORD`, dan opsional `IG_VERIFICATION_CODE` melalui secret manager/environment host; bila `loadEnvFile: true`, bridge juga memuat `.env` lokal di checkout NEXORA dan nilainya menetap pada environment proses host. Login legacy Node yang dapat meminta challenge TTY hanya tersedia dari CLI interaktif. Bridge tidak menyimpan password atau kode 2FA pada argumen command.
- `nexora.close()` / `dispose()` hanya menonaktifkan instance bridge. Ia tidak menghentikan server host, tidak menghapus data, dan tidak melakukan logout.

## Contoh aplikasi host satu-server

Repository ini sekarang menyertakan contoh host runnable di `examples/embedded-host/`. Contoh menggunakan Node `http` bawaan, mengimpor `createNexoraBridge` melalui package name, dan tetap memakai satu server milik host. Tidak ada `npm start` NEXORA kedua.

Panduan lengkap: [examples/embedded-host/README.md](./examples/embedded-host/README.md).

Pemasangan submodule dari repository aplikasi host:

```bash
git submodule add https://github.com/razzaqinspires/nexora-instagram-cli.git vendor/nexora-instagram-cli
git submodule update --init --recursive
npm pkg set "dependencies.nexora-instagram-cli=file:vendor/nexora-instagram-cli"
npm install
```

Smoke test host menguji instalasi dependency lokal `file:vendor/nexora-instagram-cli`, proses server host, bearer authentication, pembacaan queue, dan status auth lokal. Jalankan dari root repository NEXORA dengan `npm run test:embedded-host`. Tes ini tidak menghubungi Instagram untuk login, tidak mengunduh media, dan tidak memublikasikan konten.

## Interactive Control Center, panduan kontekstual, dan worker

Jalankan `npm start` atau `node src/cli.js` untuk membuka Control Center. Sepuluh kategori utama tetap dipertahankan. Ketik `?` pada prompt utama untuk panduan lengkap, atau ketik `?` pada prompt submenu untuk melihat petunjuk kategori tersebut tanpa meninggalkan submenu. Setiap aksi satu-kali akan mengembalikan proses ke Control Center; pilih `0` untuk keluar dari aplikasi.

### Mode Autopilot

| Menu Autopilot | Perilaku |
|---|---|
| Status antrean dan slot | Membaca status dan jadwal; tidak menjalankan worker. |
| Dry-run satu siklus | Discovery dan persiapan satu kali; tidak memublikasikan. Download/watermark tetap dapat terjadi untuk kandidat yang lolos kebijakan. |
| Dry-run berkelanjutan | Mengulangi discovery dan persiapan; tidak menjalankan worker upload. Hentikan dengan Ctrl+C. |
| Queue-only LIVE satu siklus | Memeriksa antrean yang sudah ada satu kali; tidak melakukan discovery. |
| Queue-only LIVE berkelanjutan | Worker untuk antrean yang sudah ada; tidak melakukan discovery. Hentikan dengan Ctrl+C. |
| Autopilot LIVE satu siklus | Menjalankan satu iterasi discovery dan worker untuk job yang sudah jatuh tempo. Setelah selesai, Control Center tampil kembali. |
| Autopilot LIVE berkelanjutan | Sebelum discovery pada setiap siklus, memeriksa dan menguras job rutin `QUEUED` yang jendela slot aslinya sudah lewat (jeda 5 menit antar-upaya), lalu menjalankan discovery hashtag, Saved Reels watcher, dan worker jadwal. |

### Kontrol LIVE secara manual

Pada `npm start`, pilih `5. Autopilot & Scheduler` lalu `10. Kontrol setelan LIVE`. Menu ini menampilkan status Permission Gate, scheduler, publish, dan auto-upload.

Pengaturan dapat diaktifkan atau dinonaktifkan satu per satu. Pengaktifan semua kontrol sekaligus hanya tersedia bila Permission Gate sudah `ENABLED` dan membutuhkan dua konfirmasi berurutan: `QUEUE REVIEWED` (pengakuan bahwa seluruh antrean telah ditinjau berdasarkan izin dan status job) lalu `ENABLE LIVE`. Menu tidak menjalankan worker secara otomatis setelah pengaturan disimpan; pengguna masih harus memilih mode LIVE dan mengetik `PUBLISH`.

Jika LIVE tertahan oleh `scheduler.enabled=false` atau `publish.enabled=false`, Control Center menampilkan `[AUTOPILOT BLOCKED — SAFETY CONFIG]` alih-alih error menu umum. Percobaan yang tertahan serta perubahan kontrol dicatat lokal pada `data/autopilot-control-audit.jsonl` (mode file privat, diabaikan Git). Catatan ini adalah riwayat guard NEXORA di perangkat, bukan bukti Instagram mendeteksi, membatasi, atau menandai akun. Status kontrol juga menampilkan `INSTAGRAM SAFETY SIGNAL — LOCAL RECORD` secara terpisah, yang membaca `data/instagram-account-safety.json`. File ini hanya merekam sinyal respons yang dikenali NEXORA (rate limit, challenge/checkpoint, autentikasi, atau integritas session) dan status jeda lokal; ia bukan pemeriksaan Account Status resmi Instagram dan ketiadaan catatan bukan jaminan akun tidak pernah mendapat pembatasan.

### Autopilot missed-backlog drain, Saved Reels backlog, dan Queue Backlog Drain

Autopilot LIVE berkelanjutan pada menu `7` otomatis memeriksa backlog terlewat pada fase pertama setiap siklus, sebelum hashtag discovery atau Saved Reels watcher. Hanya job rutin berstatus `QUEUED` yang telah melewati akhir jendela slot aslinya yang dipilih. Job masa depan, jadwal manual satu-kali, `PENDING_APPROVAL`, dan `NEEDS_REVIEW` tidak ikut. Job backlog diproses berurutan tanpa menunggu slot berikutnya; setelah setiap upaya upload selesai, worker menunggu minimal lima menit sebelum upaya backlog berikutnya. Setelah backlog terlewat bersih, Autopilot melanjutkan discovery dan publikasi terjadwal seperti biasa. Bila hasil upload ambigu, sinyal account safety muncul, atau kontrol lokal dinonaktifkan, batch berhenti sesuai pengaman.

Operasi manual terpisah tetap tersedia dari `npm start` → `5. Autopilot & Scheduler`:

- `11. Backfill Saved Reels lama ke antrean` membaca daftar Saved Reels saat ini sampai batas `discovery.savedReels.limit` (maksimal 50), menyeleksi item yang belum tercatat, memeriksa Permission Gate, mengunduh, memberi watermark, lalu menyiapkan job queue. Operasi ini **tidak mengunggah**. Permission Gate wajib `ENABLED`; hanya Reel dengan izin eksplisit untuk download, edit, watermark, dan repost yang diproses.
- `12. Queue Backlog Drain LIVE` tetap menjadi operasi manual satu-kali yang memproses semua job `QUEUED` tanpa menunggu `scheduledAt`, termasuk job yang belum melewati slotnya, satu per satu, dengan jeda minimum lima menit setelah setiap upaya upload selesai. Gate wajib `ENABLED` dan status Gate/publish pada konfigurasi lokal dibaca ulang sebelum setiap upload. Job `PENDING_APPROVAL` dan `NEEDS_REVIEW` tidak termasuk. Jika hasil upload membutuhkan pemeriksaan manual, batch berhenti.

Menu 12 dapat mengunggah lebih awal daripada jadwal asal dan melewati batas slot rutin harian; gunakan hanya setelah meninjau setiap job dan memastikan hak publikasi. Integrasi otomatis menu 7 berbeda: ia hanya mengambil job yang benar-benar melewati jendela slot, bukan seluruh antrean. Jeda lima menit adalah throttle lokal, bukan jaminan bahwa Instagram tidak akan menerapkan rate limit atau challenge. Global Account Safety Guard tetap menghentikan publikasi ketika sinyal rate limit, challenge, autentikasi, atau integritas session dikenali.

Job yang sukses melalui Backlog Drain menu 12 atau missed-backlog drain otomatis menu 7 ditandai `backlogDrained`. Reservasi slot asal dilepas untuk penjadwalan selanjutnya; tanggal, jam, dan timestamp job tetap dipertahankan sebagai jejak jadwal awal.

Perintah terminal setara:

```bash
# Siapkan backlog Saved Reels; tidak melakukan upload
node src/cli.js autopilot --saved-reels-backfill

# Drain seluruh job QUEUED dengan jarak minimum 5 menit
node src/cli.js autopilot --queue-drain
```

### Cara menjalankan worker

```bash
# Satu siklus lengkap; proses command-line berakhir setelah selesai
npm run autopilot:once

# Worker LIVE dengan discovery berkala
npm run autopilot

# Worker LIVE hanya untuk job yang sudah ada; tidak mencari Reel baru
node src/cli.js autopilot --queue-only

# Memeriksa antrean satu kali tanpa discovery
node src/cli.js autopilot --queue-only --once
```

Dari Control Center: pilih `5. Autopilot & Scheduler`, lalu `5` untuk Queue-only LIVE berkelanjutan atau `7` untuk Autopilot LIVE berkelanjutan. Menu akan meminta konfirmasi `PUBLISH` sebelum menjalankan mode LIVE. Pilih `4` untuk menjalankan worker antrean satu kali tanpa discovery.

### Saved Reels event watcher

Saat Autopilot LIVE berkelanjutan aktif, NEXORA menjalankan watcher independen pada daftar Saved Reels akun yang sedang login. Discovery hashtag tetap berjalan setiap 15 menit; watcher Saved Reels memiliki interval polling sendiri dengan nilai default 60 detik (dapat diatur dari 30–900 detik), sehingga tetap berjalan saat hashtag fallback tidak tersedia. Ketika ada Reel baru yang disimpan setelah baseline awal, NEXORA menampilkan log `[SAVED REELS NOTIFICATION]` dan langsung memasukkan item baru tersebut ke pipeline Saved Reels: validasi metadata, deduplikasi, Permission Gate, download, ekstraksi caption, watermark, lalu antrean jadwal.

Ini merupakan polling berbasis sesi Instagram, bukan push webhook. Dokumentasi webhook Instagram yang tersedia tidak menyediakan event untuk perubahan koleksi Saved Reels. Karena itu, waktu deteksi bergantung pada interval watcher, respons Instagram, dan proses yang sedang berjalan. Jika Instagram mengembalikan rate limit atau challenge/checkpoint, watcher masuk cooldown minimal 15 menit sebelum mencoba lagi. Jika lebih banyak item baru terdeteksi daripada batas `discovery.maxPerRun`, sisanya diproses pada polling berikutnya.

Watcher dan pemeriksaan backlog terlewat hanya aktif pada `npm run autopilot` / Autopilot LIVE berkelanjutan. Watcher tidak aktif pada `--once`, `--dry-run`, atau `--queue-only`. Snapshot awal mencatat Reel yang sudah tersimpan sebelum watcher mulai; item lama tidak menghasilkan notifikasi event. Untuk menyiapkan simpanan lama gunakan operasi Backfill Saved Reels secara manual. Discovery reguler tetap berjalan sesuai `scheduler.scanIntervalMinutes`.

State deduplikasi watcher disimpan lokal di `data/saved-reels-watch.json` (diabaikan Git) dan tidak memuat password atau cookie. Jangan menghapus file tersebut saat Autopilot berjalan. Atur melalui konfigurasi:

```json
"savedReels": {
  "enabled": true,
  "limit": 20,
  "watchEnabled": true,
  "watchIntervalSeconds": 60,
  "watchStateFile": "./data/saved-reels-watch.json"
}
```

Menyimpan Reel tetap bukan izin untuk mengunduh atau memublikasikan ulang. Permission Gate per-Reel tetap berlaku dan worker memeriksa izin lagi ketika jadwal upload tiba.

### Instagram session lock

Semua operasi autentikasi/sesi Instagram yang dijalankan melalui NEXORA CLI memakai satu lock bersama pada `data/.instagram-session-lock/`. Lock ini menyerialisasi operasi Python CAA (login, verifikasi, discovery, Saved Reels, download, upload, logout) dan jalur kompatibilitas Node legacy agar dua proses CLI dari checkout proyek yang sama tidak memakai sesi secara bersamaan. Proses yang menunggu menampilkan nama operasi dan PID pemegang lock.

Lock memakai antrean FIFO dalam satu proses dan direktori lock eksklusif lintas proses. Metadata pemilik hanya berisi PID proses Node, PID worker Python ketika child aktif, token acak, nama operasi yang disanitasi, dan waktu mulai; metadata ini tidak menyimpan password, cookie, atau isi session. Jika proses Node induk mati mendadak, lock tetap dipertahankan selama worker Python yang tercatat masih hidup. Lock stale baru dapat direbut setelah proses induk dan worker tercatat tidak lagi hidup; metadata yang belum terbentuk atau tidak terbaca menggunakan ambang usia 60 detik. Jika pemilik masih aktif tetapi tidak melepas lock, pemanggil akan berhenti setelah batas tunggu dan menampilkan PID/operasi yang menahan akses. Jangan hapus direktori lock secara manual selama PID pemilik atau worker masih hidup.

Mutex ini melindungi proses NEXORA yang menggunakan direktori proyek yang sama. Ia tidak mengoordinasikan proses eksternal yang mengakses file session langsung, atau checkout/repository terpisah dengan direktori data berbeda. Proses Instagram API tetap diserialisasi; pemrosesan lokal non-Instagram seperti watermark tidak perlu menahan lock ini.

---

### Alur satu iterasi LIVE

1. Worker memeriksa job antrean yang sudah jatuh tempo.
2. Mode Autopilot melakukan discovery hashtag dan Saved Reels. Mode queue-only melewati tahap ini.
3. Kandidat dideduplikasi dan diperiksa metadata, usia, relevansi, serta kebijakan izin.
4. Kandidat yang lolos diproses: download, ekstraksi caption/hashtag, dan watermark.
5. Job baru serta slot publikasinya disimpan di antrean lokal.
6. Worker memeriksa kembali job yang sudah jatuh tempo dan mengirim job yang lolos validasi ke Instagram.

`QUEUED` berarti pekerjaan tersimpan dan menunggu jadwal, bukan berarti upload selesai. `PUBLISHED` hanya dicatat setelah upload dikonfirmasi. Job yang masuk `PENDING_APPROVAL` atau `NEEDS_REVIEW` tidak boleh dianggap siap dipublikasikan.

Worker berjalan pada perangkat lokal, bukan layanan penjadwalan cloud. Terminal, perangkat, koneksi internet, dan session harus tetap tersedia ketika slot tiba. Worker LIVE dapat membuat postingan sungguhan. Gunakan hanya konten milik sendiri atau yang memiliki izin publikasi eksplisit.

---

## Authenticated Instagram Reels discovery

- Autopilot prefers Instagram's authenticated Reels search SERP through the pinned `instagrapi==3.2.26` `fbsearch_reels_v2` method when `auth_ig/instagrapi-settings.json` exists and the Python session is enabled.
- Each configured hashtag is passed as a Reels search query (for example `#robotic`). The current Reels SERP response shape `reels_serp_modules[].clips[].media` is parsed into Reel URLs, creator, caption, timestamp and engagement metadata.
- This uses Instagram's Reels search tab, not the older `tags/<hashtag>/sections/` hashtag-page endpoint. A valid empty SERP is reported separately from a malformed/unknown response shape.
- One Python client/session is reused for the whole configured hashtag batch. The default cooldown is 5 seconds between queries and can be changed with `search.authenticatedHashtagDelayMs`.
- `search.useAuthenticatedHashtagSearch` defaults to `true`. Set it to `false` to use the public web-search fallback instead.
- If Instagram returns a rate limit, challenge, or other authenticated API error, the discovery cycle stops without automatic retries or silent fallback. Verify the account through the official Instagram app/site before another attempt.
- The per-Reel Permission Gate is enabled by default (`permission.enabled=true`). Public visibility or search discovery alone is not permission to download, edit, watermark, or repost.
- Use `node src/cli.js permission status` to inspect it. `permission enable` restores strict per-Reel permission-record checks across CLI workflows. The owner may explicitly run `permission disable` to bypass every check owned by the Permission Gate across Autopilot, queue, backfill, direct download/upload, and scheduled publishing.
- Every Gate toggle and per-Reel bypass is written to the local JSONL audit file configured by `permission.auditFile` (default `data/permission-bypass-audit.jsonl`). Relevance, metadata, media validation, deduplication, URL and storage-path checks remain active.
- With the Gate disabled, all Permission-Gate-owned checks are bypassed across Autopilot LIVE, queue-only, scheduled publishing, Queue Backlog Drain, Saved Reels Backfill, and direct download with auto-upload: per-Reel permission records, evidence references, reuse scopes, and queue approval/confirmation requirements do not block processing. New queue jobs enter `queued` immediately; legacy `pending_approval` jobs are released by the owner override. Every bypass is recorded in the local audit log.
- Queue Backlog Drain remains subject to separate operational controls: `publish.enabled=true`, valid queue state and Instagram Reel URL, safe project paths, existing/valid media files, upload-result ambiguity handling, cooldown, and Global Account Safety Guard. These are not Permission Gate rules and are not disabled by its toggle.
- With the Gate enabled, all per-Reel permission checks remain strict: a valid approved record, evidence reference, required reuse scopes, and valid approval state are required before processing.
- Disabling the Permission Gate does not prevent the operator from enabling scheduler, publish, or auto-upload controls. Those independent LIVE switches still require their own explicit menu confirmation and remain subject to their own enabled/disabled state.
- Use that owner override only for media you own or have explicit permission to publish. The Gate is an operational override, not a way to obtain creator consent.
- Standalone `download <reel-url> --upload` follows the same Gate state: Gate DISABLED bypasses the per-Reel permission check and allows the requested upload to continue when the independent publishing settings permit it; Gate ENABLED requires valid permission. Manual `upload <file>` without source-Reel metadata remains a separate local-file workflow.

## Candidate relevance filter (v1.23.0)

- Hashtag discovery and Saved Reels remain separate discovery sources; both enter the same candidate pipeline.
- A Reel returned by a configured hashtag query keeps that query as its source relevance signal.
- Hashtag discovery candidates are checked against their query and configured topic keywords using deterministic keyword/phrase matching.
- Saved Reels use a separate policy path: the current implementation bypasses the same topic-relevance and maximum-age filtering applied to hashtag discovery. This behavior is surfaced in the `[SAVED REELS POLICY]` log. Metadata validation and deduplication still apply; per-Reel permission checks follow the global Permission Gate ON/OFF state.
- Set `discovery.relevance.enabled=false` only to bypass the hashtag-discovery relevance filter. This setting does not alter the Permission Gate.
- The scheduled upload worker checks per-Reel permission again when a job becomes due. With the Gate enabled, a job without valid permission is moved to `pending_approval`; with the Gate disabled, the owner override is audited.

## v1.22.0 watermark refinement

- Teks `@xarvionex` memakai Space Grotesk SemiBold secara eksplisit ketika konfigurasi lama masih menunjuk ke Inter Display; baseline teks diturunkan 10% dari diameter simbol agar sedikit lebih rendah.
- Stroke lingkaran logo kini putih tetap dengan ketebalan 1% dan opacity 50%, tidak lagi berubah mengikuti luminansi video.
- Perbaikan berjalan langsung di mesin render, termasuk saat render dipanggil tanpa migrasi konfigurasi CLI.


- Pull the latest main branch and run npm ci.
- Install the pinned Python dependencies from python/requirements.txt in Python 3.11+.
- The primary Python session remains at auth_ig/instagrapi-settings.json; it is not deleted, migrated, or rewritten by this release.
- instagram-private-api is no longer a required npm dependency. Node legacy login/import/remote logout paths require that SDK to be installed separately and are not recommended.
- Use auth login --provider python, auth verify --provider python, and auth python-import for the supported authentication path.
- Existing Node session files are retained. They are not compatible with Python CAA and cannot be remotely verified without the optional legacy SDK.
- Do not run npm audit fix --force; this release removes the obsolete dependency tree rather than forcing a breaking SDK downgrade.

See [docs/UPGRADE_V1.19.md](docs/UPGRADE_V1.19.md) for the update procedure, [docs/UPGRADE_V1.18.md](docs/UPGRADE_V1.18.md) for the historical v1.18 migration, and [docs/MODULE_SELECTION.md](docs/MODULE_SELECTION.md) for provider boundaries.

---

# Nexora Instagram CLI v1.17.0

Aplikasi terminal mandiri untuk pencarian publik, login dan penyimpanan session lokal, download media, serta publikasi video ke feed akun Instagram. Ini bukan plugin WhatsApp/Baileys.

# Perubahan v1.16.1

- Memperketat failover: HTTP 400 generik tidak memicu provider kedua; hanya `needs_upgrade`, penolakan versi eksplisit, dan launcher 404 yang dikenali.
- Runtime otomatis memilih `.venv` lokal sebelum interpreter Python sistem.

# Perubahan v1.16.0

- `auth login` memvalidasi session yang ada, mencoba Node.js sebagai primary, lalu Python CAA sebagai fallback satu kali hanya untuk kegagalan kompatibilitas client.
- Kredensial diminta sekali; password diteruskan ke child process lokal bila fallback diperlukan dan tidak disimpan ke registry/log.
- Challenge, 2FA yang belum selesai, HTTP 429, pembatalan, dan error ambigu tidak memicu fallback.
- Registry provider aktif dan event ledger hanya menyimpan metadata non-rahasia.
- Session Node/Python tetap terpisah; verifikasi Python memeriksa username yang diminta.
- Registry menggunakan permission owner-only dan pemeriksaan symlink.
- Login live tetap harus diuji di perangkat pengguna.

# Perubahan v1.15.0

- `auth login` memakai orchestrator Node-first dan Python CAA fallback terbatas untuk inkompatibilitas client.
- `auth verify` memeriksa session CAA tanpa mengirim password atau memulai login baru.
- `--migrate-app-profile` memperbarui profil aplikasi lama hanya atas permintaan eksplisit.
- `auth status` menampilkan status session Python dan Node secara terpisah.
- Session CAA Python tetap tidak kompatibel dengan session Node; fitur download/upload Node belum otomatis memakai session CAA.

# Perubahan v1.14.0

- Menambahkan fallback autentikasi Python menggunakan instagrapi==3.2.26, Python 3.11+, dan CAA/Bloks sebagai jalur utama.
- Menambahkan auth python-login, auth python-status, dan auth python-diagnose.
- Session Python disimpan terpisah dari session Node pada auth_ig/instagrapi-settings.json; formatnya belum dapat digunakan oleh fitur download/upload Node.
- Penyimpanan session Python memakai atomic write dan permission owner-only. Error hanya menampilkan metadata aman.
- Menambahkan unit test Python dan CI pada Python 3.11/3.12/3.13. Login live tetap harus diuji dari perangkat pengguna.

## Login, impor session, dan menjalankan CLI

Password selalu dimasukkan melalui prompt tersembunyi; jangan menuliskannya sebagai argumen CLI.

```bash
node src/cli.js auth login xarvionex --provider auto
node src/cli.js auth login xarvionex --provider python
node src/cli.js auth status --local
node src/cli.js auth verify --provider python
```

### Memakai session dari WB selfbot

Untuk session lama yang dibuat oleh `instagram-private-api` dan diekspor menggunakan `ig.state.serialize()`, importer Node memerlukan SDK legacy yang tidak lagi termasuk dependency utama. Jalur ini hanya untuk pemulihan kompatibilitas. Untuk instalasi standar v1.19.0, gunakan session Python melalui `auth python-import`. File sumber harus berupa JSON state mentah yang kompatibel. Jangan mengirimkan file `.env`, cookie browser, database SQLite, atau isi session ke chat.

```bash
# Ganti path ini dengan lokasi file ekspor WB selfbot yang benar
node src/cli.js auth import "/path/absolut/wbself-session.json"
node src/cli.js auth verify --provider node
node src/cli.js auth status
```

Jika file WB selfbot adalah settings JSON milik `instagrapi` yang memiliki `uuids`, `device_settings`, dan `authorization_data.sessionid`, gunakan importer Python:

```bash
node src/cli.js auth python-import "/path/absolut/instagrapi-settings.json"
node src/cli.js auth verify --provider python
```

Kedua format tidak dapat dipertukarkan. Import Node memulihkan state dengan `ig.state.deserialize()` dan memvalidasi `currentUser()`; import Python memeriksa struktur settings secara lokal, kemudian verifikasi server dilakukan terpisah dengan `account_info()`. File sumber tidak diubah.

### Instalasi lengkap dari awal

```bash
git clone https://github.com/razzaqinspires/nexora-instagram-cli.git
cd nexora-instagram-cli
npm ci
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r python/requirements.txt
npm run check
npm test
node src/cli.js doctor
node src/cli.js auth python-diagnose
```

Di Windows PowerShell:

```powershell
py -3 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r python/requirements.txt
```

### Menjalankan CLI

```bash
node src/cli.js --help
node src/cli.js doctor
node src/cli.js auth diagnose
node src/cli.js auth python-diagnose
node src/cli.js auth login xarvionex --provider auto
node src/cli.js auth status
node src/cli.js auth verify
npm start
node src/cli.js search "#robotics" --type reel
node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/" --no-upload
node src/cli.js upload "downloads/video.mp4" --caption "Caption video"
```

**Batas teknis:** login live masih bergantung pada protokol yang diterima Instagram. Provider Python `instagrapi` dapat ditolak Instagram atau meminta challenge. SDK Node `instagram-private-api@1.46.1` tidak lagi dipasang sebagai dependency utama karena rantai dependensinya memiliki kerentanan yang tidak dapat diperbaiki tanpa perubahan breaking pada SDK; jalur legacy hanya tersedia bila dipasang secara terpisah. Mode `auto` memilih Python CAA dan tidak mengulang login untuk challenge, HTTP 429, password salah, atau error ambigu. Session Node dan Python tetap merupakan dua format terpisah.
# Perubahan v1.13.7

- Memperluas diagnostik autentikasi untuk menelusuri rantai `Error.cause` hingga tiga lapisan pembungkus.
- Mengambil status HTTP, endpoint API, error type, kelas exception, dan kode transport hanya dari field yang diizinkan.
- Menampilkan kode jaringan seperti `ECONNRESET` tanpa mencetak pesan mentah, URL arbitrer, header, response body, cookie, atau token.
- Menambahkan pengujian untuk exception generik dan error HTTP yang dibungkus.
- Tidak mengubah endpoint login, identitas aplikasi, atau perilaku autentikasi; tidak ada retry otomatis.


- Menambahkan `auth diagnose` untuk memeriksa Node.js, versi SDK, versi/build Android yang dikirim SDK, endpoint login, dan status file session tanpa membaca isi session.
- Menambahkan `auth diagnose --probe` / `npm run auth:probe` untuk satu request `launcher/sync` tanpa username/password dan tanpa menyimpan session.
- Menampilkan secara terpisah hasil bootstrap password key dan status login akun; keberhasilan probe tidak diklaim sebagai keberhasilan autentikasi.
- Merangkum error berdasarkan status HTTP, endpoint, dan kelas error; response body, password, cookie, token, dan challenge payload tidak dicetak.
- Mengidentifikasi batas autentikasi SDK saat ini: `instagram-private-api@1.46.1` mengirim app version `222.0.0.13.114` dan memakai endpoint login legacy. Launcher bootstrap tidak memperbarui protokol login.
- Menambahkan tiga unit test untuk probe, redaksi diagnostik, dan diagnosis versi klien. Verifikasi CI akan dijalankan untuk Node.js 20 dan 22.

# Perubahan v1.13.5

- Memindahkan konfigurasi bawaan ke `config/config.example.json`; file `config/config.json` dibuat otomatis pada peluncuran pertama dan diabaikan Git.
- Pembaruan kode tidak menimpa pengaturan lokal atau menimbulkan konflik pada file konfigurasi saat `git pull`.
- Pembuatan konfigurasi menggunakan exclusive-create, tidak menimpa file yang sudah ada, dan menolak path symlink.
- Menambahkan empat pengujian konfigurasi untuk inisialisasi, preservasi pengaturan pengguna, dan penolakan symlink. Verifikasi lokal: `npm run check` berhasil dan `npm test` lulus 75/75.

# Perubahan v1.13.4

- Memperbaiki sinkronisasi versi: `config.app.version` mengikuti versi `package.json`, tidak lagi dipaksa kembali ke `1.13.1`.
- Menghapus penyimpanan username hasil login/impor ke `config/config.json`; kredensial sesi tetap berada di file session lokal.
- Memperketat `.gitignore` untuk token npm, sesi, cookie, private key, serta direktori runtime.
- Menambahkan GitHub Actions CI untuk Node.js 20 dan 22, termasuk pemeriksaan sintaks dan seluruh unit test.
- Menambahkan lima pengujian versi dan migrasi konfigurasi. Verifikasi lokal: `npm run check` berhasil dan `npm test` lulus 71/71.

# Perubahan v1.13.3

- Login melakukan `launcher.preLoginSync()` hanya ketika password-encryption key belum tersedia, lalu memvalidasi kedua key sebelum `account.login()`.
- Login dihentikan dengan aman bila bootstrap tidak menyediakan key, untuk menghindari fallback internal ke endpoint QE lama.
- Menambahkan pengujian bootstrap launcher, cached key, fail-closed, dan key dari response headers.

# Perubahan v1.13.2

- **Pemulihan startup berbasis waktu saat ini.** Pada pukul 19.00 WIB, slot 09.00 dan 12.00 dianggap kedaluwarsa; slot 18.00 dapat dipakai segera hanya jika masih dalam jendela dan belum dipesan. Pada pukul 20.00 tepat atau setelahnya, kandidat berikutnya diarahkan ke 09.00 hari berikutnya.
- Job tertunda dari sesi terminal yang mati dihitung dari waktu awal slot (`slotAt`), bukan waktu job terakhir dijadwalkan. Contoh: job 09.00 yang belum terbit saat Nexora dinyalakan pukul 19.00 dipindahkan ke slot 18.00 jika kosong, lalu antrean berikutnya berlanjut ke besok 09.00.
- Perintah `queue` dan `autopilot --status` sekarang menampilkan waktu lokal dan status slot hari ini: `EXPIRED`, `ACTIVE`, `UPCOMING`, atau `RESERVED`.
- Validasi antrean diperketat: timestamp epoch harus integer aman, zona waktu harus valid, riwayat slot harus unik dan hanya memuat jam resmi, tidak boleh ada benturan antara slot aktif dan riwayat, file mentah dan file edit harus berbeda, serta hasil edit wajib berformat MP4.
- Pemeriksaan path media kini memeriksa ancestor yang sudah ada untuk mendeteksi symlink keluar, termasuk ketika file tujuan belum dibuat. File watermark juga harus berada di proyek dan tidak boleh berupa symlink keluar.
- Penyimpanan konfigurasi menggunakan file sementara unik, permission terbatas, `fsync`, dan atomic rename, sama seperti antrean serta riwayat. Log judul video membersihkan control character agar metadata eksternal tidak dapat menyisipkan baris atau escape sequence ke terminal.
- Watermark tetap memakai satu aset PNG horizontal pra-komposisi: logo diikuti teks **@xarvionex** tebal dalam satu baris. Tidak ada auto-wrap, tidak ada pemampatan hanya pada teks, opacity default 50%, dan seluruh lock-up diskalakan secara proporsional.
- Menambahkan pengujian startup 19.00 dengan job pagi/siang tertunda, startup tepat 20.00, benturan slot riwayat, reuse path media, dan validasi hasil edit MP4.

# Perubahan v1.13.0

- **Penjadwalan berdasarkan jendela waktu yang tegas.** Setiap slot berlaku selama `scheduler.windowMinutes` sejak jam slot, menggunakan interval setengah terbuka `[slotAt, slotAt + window)`. Dengan default 120 menit: 09.00 berlaku sampai sebelum 11.00, 12.00 sampai sebelum 14.00, dan 18.00 sampai sebelum 20.00 WIB.
- Slot yang sudah lewat tidak pernah dipakai ulang sebagai slot hari yang sama. Jika proses mulai 19.00, 09.00 dan 12.00 ditandai lewat; 18.00 masih bisa dipakai segera jika belum terisi. Mulai 20.00 tepat, semua slot hari itu lewat dan kandidat baru masuk 09.00 hari berikutnya.
- Pemulihan antrean menghitung keterlambatan dari `slotAt` asli, bukan `scheduledAt`. Ini menutup bug ketika sebuah job disiapkan pukul 19.00 untuk slot 18.00 lalu terminal baru hidup lagi setelah pukul 20.00.
- Pemeriksaan startup sekarang menampilkan waktu lokal dan status setiap slot (`expired`, `active`, `upcoming`, atau `reserved`) sebelum siklus autopilot berjalan.
- Validasi konfigurasi menolak jendela posting yang saling tumpang tindih. Default 120 menit dengan jarak slot terdekat 180 menit tetap valid.
- **Queue fail-closed.** JSON antrean yang rusak, skema lebih baru, ID/URL/slot ganda, slot di luar konfigurasi, timestamp tidak cocok dengan zona waktu, caption terlalu panjang, atau status yang tidak dikenal akan menghentikan autopilot tanpa mengosongkan atau menghapus antrean.
- Validasi queue juga menolak URL non-Reel, path absolut atau traversal (`..`), ekstensi bukan video, file sementara yang dipakai dua job aktif, dan lebih dari tiga job per hari.
- File video antrean dibatasi ke dalam `download.directory`; symlink yang mengarah ke luar folder download atau proyek ditolak sebelum upload/cleanup.
- Riwayat discovery yang rusak tidak lagi dianggap kosong. Autopilot berhenti agar URL yang pernah dipublikasikan tidak tanpa sengaja diproses ulang.
- Penulisan queue/riwayat memakai file sementara unik, permission `0600`, `fsync`, dan atomic rename. Folder data dibuat dengan permission `0700` pada sistem yang mendukungnya.
- Lock autopilot menggunakan exclusive-create, pemeriksaan PID, menolak lock symlink/lock rusak, dan hanya menghapus lock milik proses saat ini.
- **Watermark diperbarui menjadi satu lock-up horizontal tetap:** logo X + `@xarvionex` dalam aset PNG pra-render. Seluruh lock-up diproses sebagai satu baris, sehingga teks tidak ter-wrap oleh FFmpeg.
- Ukuran lock-up dinaikkan secara proporsional ke 42% sisi terpendek video (dapat diatur 20–65%); keseluruhan lock-up tetap satu baris, opacity default 50%, dan posisi kiri bawah. Tidak ada stretch atau crop frame video.
- Lock-up disimpan sebagai PNG pra-render; FFmpeg tidak memerlukan file font saat runtime. Catatan lisensi font sumber desain disertakan sebagai provenance.
- Instalasi lama yang memakai watermark default v1.12.0 otomatis dimigrasikan ke `assets/xarvionex-lockup.png` dan ukuran baru. WatermarkPath khusus yang diatur sendiri tetap dipertahankan.
- Pengujian baru mencakup startup pukul 19.00, batas tepat pukul 20.00, slot malam yang sudah terisi, pemulihan late-start job, queue corruption/schema, duplikasi URL/slot, path traversal, dan aset lock-up satu baris.

## Kebijakan slot dan contoh terminal

Dengan `timeZone: "Asia/Jakarta"`, `slots: ["09:00", "12:00", "18:00"]`, dan `windowMinutes: 120`, simulasi startup adalah:

| Terminal mulai | 09.00 | 12.00 | 18.00 | Slot berikutnya |
|---|---|---|---|---|
| 07.00 | Menunggu | Menunggu | Menunggu | Hari ini 09.00 |
| 10.00 | Aktif sampai 11.00 | Menunggu | Menunggu | Hari ini 09.00 bila kosong; lalu 12.00 |
| 11.00 | Lewat | Menunggu | Menunggu | Hari ini 12.00 |
| 13.00 | Lewat | Aktif sampai 14.00 | Menunggu | Hari ini 12.00 bila kosong; lalu 18.00 |
| 15.00 | Lewat | Lewat | Menunggu | Hari ini 18.00 |
| 19.00 | Lewat | Lewat | Aktif sampai 20.00 | Hari ini 18.00 bila kosong; jika penuh besok 09.00 |
| 20.00 | Lewat | Lewat | Lewat | Besok 09.00 |
| 21.00 | Lewat | Lewat | Lewat | Besok 09.00 |

Satu job hanya menempati satu slot. Slot berstatus `published`, `queued`, `uploading`, atau `needs_review` tetap dianggap terpesan; slot tidak dipakai ulang untuk posting kedua. Jika sebuah job tertinggal saat terminal mati, job dipindahkan ke slot kosong berikutnya menggunakan waktu mulai slot aslinya. Job ambigu saat upload tidak di-retry otomatis.

## Perubahan v1.10.0

- Caption asli dan hashtag dari metadata postingan sumber otomatis diteruskan ke video yang diunggah.
- Mengambil caption dari session Instagram bila tersedia, dengan metadata `yt-dlp` sebagai fallback.
- Mempertahankan teks, emoji, mention, hashtag, dan line break; caption tidak ditulis ulang.
- `--caption` menjadi override manual; `publish.defaultCaption` dipakai bila caption sumber tidak tersedia.
- Menambahkan `publish.preserveSourceCaption` untuk mengaktifkan/menonaktifkan penerusan caption sumber.
- Menambahkan pengujian unit untuk ekstraksi metadata caption dan prioritas caption upload.

## Perubahan v1.9.2

- Setelah download, editor menambahkan lock-up logo XARVIONEX + `@xarvionex` di kiri bawah dengan opasitas 50%.
- Ukuran watermark kecil dan dihitung proporsional dari sisi terpendek video untuk 1:1, vertical/Reels, dan landscape.
- Resolusi, rasio, dan framing video sumber dipertahankan; overlay tidak meng-crop atau me-resize frame utama.
- Video hasil edit otomatis diunggah ke Instagram. Setelah upload berhasil, file asli/mentah dan file hasil edit sama-sama dihapus secara default.
- Bila render atau upload gagal, file mentah dan hasil render tidak dihapus agar bisa dipulihkan atau dicoba ulang.
- Kebijakan retensi file sumber dan hasil edit dapat diatur secara terpisah; resolusi tampilan dan durasi hasil render diverifikasi sebelum upload.

## Perubahan v1.8.0

- Memperbaiki pemeriksaan hasil render untuk memvalidasi resolusi tampilan dan durasi agar output tidak mengubah ukuran video sumber.
- Pada versi ini file hasil edit tetap disimpan setelah upload; v1.9.2 mengubahnya agar file asli dan hasil edit sama-sama dibersihkan setelah upload sukses.

## Perubahan v1.6.0

- Menambahkan editor video otomatis berbasis FFmpeg setelah file video berhasil diunduh dan sebelum upload ke Instagram.
- Menggunakan aset logo XARVIONEX dari pengguna dan menampilkan komposisi `[logo] @xarvionex` di pojok kiri bawah.
- Opasitas watermark 50% dengan ukuran dan margin yang dihitung dari sisi video terpendek sehingga konsisten untuk 1:1, vertical/Reels, dan landscape.
- Menghasilkan file MP4 baru dengan video H.264, audio AAC bila sumber memiliki audio, serta fast-start untuk kompatibilitas upload.
- Mengunggah file hasil edit, bukan file mentah. File mentah dihapus setelah upload berhasil; perilaku penghapusan hasil edit disempurnakan pada v1.8.0.
- Jika render atau upload gagal, file mentah tidak dihapus. File hasil render yang gagal dibuat dibersihkan.
- Menambahkan opsi konfigurasi untuk watermark, skala, margin, opasitas, dan penghapusan file.
- Memperbarui pemeriksaan `doctor` dan menambahkan pengujian untuk rasio video, transparansi, validasi konfigurasi, dan nama file output.

## Perubahan v1.5.0

- **Auto-upload aktif secara default:** setiap proses download yang menghasilkan video akan menerbitkan video tersebut ke feed akun Instagram pada session yang sedang login.
- Prosesnya berurutan: download selesai dan file lolos validasi, lalu video otomatis diproses dan diunggah. File foto tidak dipublikasikan oleh fitur auto-upload video.
- Tidak ada prompt konfirmasi atau prompt caption pada mode otomatis. `publish.defaultCaption` digunakan; jika kosong, video diterbitkan tanpa caption.
- Gunakan `--no-upload` untuk menonaktifkan auto-upload hanya pada satu perintah download.
- Pengaturan `download.uploadAfterDownload` tetap dapat dimatikan permanen melalui `config/config.json` atau perintah `config set`.
- Konfigurasi instalasi v1.4.0 dan lebih lama dimigrasikan satu kali ke auto-upload aktif. Setelan lain dipertahankan.
- Publikasi memakai session lokal, membuat cover JPEG, memeriksa metadata melalui `ffprobe`, dan mengonversi video yang tidak kompatibel ke MP4/H.264/AAC.
- `upload <file-video>` tetap tersedia untuk mengunggah file lokal secara manual.

## Perubahan v1.4.0

- Menambahkan publikasi video lokal ke feed Instagram dengan session tersimpan.
- Menambahkan opsi `download <URL> --upload` untuk meminta publikasi video setelah download.
- Menambahkan `upload <file-video>` untuk memublikasikan video lokal secara terpisah.
- Membuat cover JPEG otomatis dari frame video menggunakan FFmpeg, atau menerima `--cover cover.jpg`.
- Memeriksa metadata video dengan `ffprobe`; video yang tidak kompatibel dapat dikonversi otomatis ke MP4/H.264/AAC.
- Memeriksa ukuran file, memvalidasi cover JPEG, menggunakan caption, dan membersihkan file sementara setelah proses.

## Perubahan v1.3.0

- Mempertahankan format session `instagram-private-api` yang dipakai `selfbot.zip`: `generateDevice()`, `state.deserialize()`, `account.currentUser()`, dan `state.serialize()`.
- Login terminal dengan password tersembunyi, dukungan kode 2FA manual, dan verifikasi identitas sebelum session disimpan.
- Impor session JSON dari proyek lain yang menggunakan `instagram-private-api`.
- Folder session dibuat dengan permission `0700` dan file session `0600` pada Linux/macOS/Termux.
- Penulisan session memakai file sementara lalu atomic rename; file sementara dibersihkan jika penyimpanan gagal.
- `auth status --local` memeriksa file session tanpa menghubungi Instagram; `auth status` memvalidasi session secara online.
- Session hanya ditulis ulang setelah request bila `session.saveAfterRequests=true`.
- `.env` dibaca dari direktori proyek melalui `dotenv`. Password tetap lebih aman dimasukkan saat prompt tersembunyi.
- Menambahkan helper teruji untuk normalisasi URL, ekstraksi shortcode, konversi media ID, sanitasi nama file, dan pemilihan hasil.
- Download sesi membatasi host CDN, ukuran file, serta menghapus file parsial bila unduhan terputus.

## Sumber pola login

### Direct login flow (v1.13.2)

Versi ini menyelaraskan login baru dengan urutan pada `selfbot.zip`: `IgApiClient()` → `state.generateDevice(username)` → `account.login(username, password)` → verifikasi username dari respons login → `state.serialize()` dan simpan session. `simulate.preLoginFlow()` dan `simulate.postLoginFlow()` tidak dipanggil. Ini menghindari panggilan simulasi tambahan yang tidak digunakan oleh selfbot referensi. Jika server tetap mengembalikan `Your version of Instagram is out of date`, berarti server menolak identitas/versi klien yang dibawa SDK; jangan mengulang login atau memalsukan fingerprint.


`selfbot.zip` menggunakan `instagram-private-api` dengan alur:

1. Membuat client `IgApiClient`.
2. Memanggil `ig.state.generateDevice(process.env.IG_USERNAME)`.
3. Mencoba membaca `auth_ig/session.json`.
4. Memulihkan state melalui `ig.state.deserialize(JSON.parse(raw))`.
5. Memvalidasi sesi melalui `ig.account.currentUser()`.
6. Jika belum ada sesi valid, login menggunakan `ig.account.login(username, password)`.
7. Menyimpan state dari `ig.state.serialize()` ke JSON. Login baru dilakukan langsung melalui `account.login()` tanpa pre-login/post-login simulation.

CLI ini mempertahankan format state tersebut agar file session hasil `instagram-private-api` bisa diimpor. ZIP sumber yang diberikan tidak menyertakan file `auth_ig/session.json`, sehingga tidak ada sesi aktif yang bisa dipindahkan otomatis. Jangan menyalin atau membagikan file `.env` dari proyek sumber.

## Keamanan

- Session berisi cookie/token login. Jangan bagikan `auth_ig/session.json`, jangan masukkan ke ZIP rilis, dan jangan commit ke Git.
- Gunakan akun milik sendiri. `instagram-private-api` adalah library pihak ketiga dan bukan API resmi Meta; Instagram dapat mengubah protokol, menolak login, atau meminta verifikasi tambahan.
- Jika Instagram meminta checkpoint/challenge, selesaikan melalui aplikasi atau situs Instagram resmi. CLI tidak melewati CAPTCHA, checkpoint, atau verifikasi keamanan.
- Gunakan downloader hanya untuk konten yang kamu miliki atau berhak simpan.
- Tidak membutuhkan Meta API access token. Login menggunakan username/password yang dimasukkan saat runtime.
- `IG_PASSWORD` dapat dibaca dari environment untuk lingkungan non-interaktif, tetapi tidak disarankan menyimpannya dalam `.env` pada perangkat bersama.

## Persyaratan

- Node.js 20+
- Python 3 + pip untuk `yt-dlp` dan `gallery-dl`; Python 3.11+ untuk engine login CAA opsional
- FFmpeg dan ffprobe diperlukan untuk fitur upload video (membuat cover dan konversi format); FFmpeg juga disarankan untuk download.

## Instalasi Linux / Termux

```bash
pkg update -y
pkg install nodejs python ffmpeg -y
python -m pip install -U yt-dlp gallery-dl
npm install
npm run check
npm test
node src/cli.js doctor
```

Jika pip menolak instalasi global karena PEP 668, gunakan virtual environment atau paket resmi distribusi.

## Login dan session

### Fallback autentikasi Python (CAA/Bloks)

Engine Node instagram-private-api@1.46.1 tetap memakai login legacy dan sudah ditolak dengan needs_upgrade pada akun yang diuji. Fallback Python menggunakan instagrapi==3.2.26, yang menjalankan CAA/Bloks sebagai jalur login default. Upstream mensyaratkan Python 3.11+ dan private HTTP/2 melalui curl_cffi.

Instalasi di lingkungan Linux/macOS:

```bash
python3 --version
python3 -m venv .venv-instagram
source .venv-instagram/bin/activate
python -m pip install -r python/requirements.txt
node src/cli.js auth python-diagnose
```

Jalankan satu percobaan login:

```bash
node src/cli.js auth python-login xarvionex
# atau
npm run auth:python
```

Untuk akun yang memang meminta kode 2FA:

```bash
node src/cli.js auth python-login xarvionex --two-factor
```

Username dapat diberikan sebagai argumen; password dan kode verifikasi dimasukkan melalui prompt tersembunyi. Challenge email/SMS yang didukung library meminta kode melalui prompt. Checkpoint yang memerlukan tindakan manual harus diselesaikan lewat aplikasi/situs Instagram resmi. HTTP 429 berarti hentikan percobaan; Nexora tidak menambahkan retry buta. Sesuai dokumentasi upstream, instagrapi dapat melanjutkan ke tahap legacy hanya ketika respons CAA Instagram secara eksplisit mengandung marker CAA_LOGIN_FALLBACK.

Session Python disimpan di auth_ig/instagrapi-settings.json dengan permission terbatas. File itu berbeda format dengan auth_ig/session.json milik instagram-private-api dan **tidak dapat langsung dipakai oleh modul download/upload Node**. Perintah ini menguji engine login CAA secara terpisah; integrasi sesi lintas-engine memerlukan adapter dan pengujian tersendiri. Login sukses dari Python belum membuktikan bahwa fitur publishing Node dapat menggunakan sesi tersebut.

Instalasi instagrapi memakai dependency curl_cffi; ketersediaan wheel/runtime bergantung pada platform. CI proyek mengujinya di Ubuntu, bukan Android/Termux. Jika dependency native gagal dipasang di Termux, jangan memaksa instalasi dengan mematikan pemeriksaan build; jalankan fallback ini di lingkungan Python 3.11+ yang kompatibel.

### Login engine Node (legacy)

Login pertama kali pada engine Node (v1.13.7 memakai launcher key bootstrap sebelum endpoint login legacy):

```bash
node src/cli.js auth login
# atau
node src/cli.js auth login username_kamu
```

Password dimasukkan tanpa ditampilkan. Jika 2FA diminta, masukkan kode yang dikirim Instagram atau kode authenticator. Session baru ditulis setelah respons `account.login()` (atau 2FA) mengembalikan username yang sama dengan akun yang diminta.

### Diagnosis autentikasi

Jalankan pemeriksaan lokal terlebih dahulu:

```bash
node src/cli.js auth diagnose
```

Untuk memeriksa satu kali endpoint launcher tanpa mengirim password:

```bash
node src/cli.js auth diagnose --probe
# setara dengan
npm run auth:probe
```

Probe hanya menguji apakah launcher memberikan password-encryption key. Probe **tidak** menguji login akun, tidak mengirim username/password, tidak memvalidasi challenge, dan tidak menyimpan session.

**Batas login versi 1.13.6:** dependency `instagram-private-api@1.46.1` masih mengirim app version Android `222.0.0.13.114` (build code `350696709`) dan mengirim login ke `POST /api/v1/accounts/login/`. Launcher bootstrap hanya menyiapkan kunci enkripsi; ia tidak mengganti endpoint atau protokol login. Bila Instagram membalas `Your version of Instagram is out of date`, jangan ulangi login berkali-kali. Diagnosis ini akan mencatat versi klien dan detail HTTP yang sudah disaring.

Engine CAA Python dipilih sebagai fallback pertama karena dokumentasi upstream instagrapi menyediakan alur CAA bawaan dan API login yang terdokumentasi. Ini bukan pengganti otomatis engine Node: format session berbeda, dan login live belum dibuktikan berhasil pada akun ini.

Referensi teknis:
- https://github.com/dilame/instagram-private-api/blob/master/src/core/constants.ts
- https://github.com/dilame/instagram-private-api/blob/master/src/repositories/account.repository.ts
- https://github.com/MatheusOliveira-dev/igflare
- https://matheusoliveira-dev.github.io/igflare/guide/migrating

Periksa file session tanpa request jaringan:

```bash
node src/cli.js auth status --local
```

Validasi session ke Instagram:

```bash
node src/cli.js auth status
```

Logout dari Instagram dan hapus file lokal:

```bash
node src/cli.js auth logout
```

Hanya hapus salinan lokal (tidak mengirim logout ke server Instagram):

```bash
node src/cli.js auth logout --local
```

### Impor session dari selfbot

Jika kamu memiliki file state hasil login dari proyek selfbot, salin file itu ke perangkat CLI atau gunakan path absolut:

```bash
node src/cli.js auth import /path/ke/auth_ig/session.json
```

CLI membaca JSON, memulihkan state, memvalidasi akun melalui `account.currentUser()`, lalu menyimpan salinan ke lokasi `session.file` di config. File sumber tidak dihapus atau diubah.

### Impor session instagrapi (Python CAA)

Perintah `auth import` di atas hanya untuk state milik Node `instagram-private-api`. Untuk file settings hasil login `instagrapi`/Python, gunakan jalur terpisah:

```bash
node src/cli.js auth python-import /path/ke/instagrapi-settings.json
node src/cli.js auth verify
node src/cli.js auth python-status
```

Impor Python hanya memvalidasi struktur JSON secara lokal dan menyalin settings ke `auth_ig/instagrapi-settings.json` dengan permission owner-only. Impor tidak menghubungi Instagram, tidak menjalankan login, dan tidak mengubah file sumber. Setelah impor, `auth verify` memanggil `account_info()` untuk memeriksa apakah session masih berlaku; tidak mengirim password dan tidak mencoba login ulang. Gunakan `--replace` hanya jika memang ingin mengganti session Python yang sudah ada:

```bash
node src/cli.js auth python-import /path/ke/instagrapi-settings.json --replace
```

Kedua format session tetap terpisah. File settings mengandung kredensial sesi yang dapat memberi akses ke akun; jangan unggah, commit, atau bagikan file tersebut.

## Penggunaan

Menu interaktif:

```bash
npm start
```

Pencarian:

```bash
node src/cli.js search "street photography"
node src/cli.js search "#landscape" --type post
node src/cli.js search "anime edit" --type reel
node src/cli.js search "@instagram"
```

Pencarian username memakai `ig.user.search()` jika session valid dan `search.useAuthenticatedUserSearch=true`. Pencarian keyword/hashtag menggunakan DuckDuckGo publik; ini bukan pencarian indeks internal Instagram dan hasil dapat terbatas.

Download:

```bash
node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/"
node src/cli.js download "https://www.instagram.com/p/SHORTCODE/"
```

Jika session aktif dan `download.authenticatedFirst=true`, CLI mencoba mengambil media melalui session terlebih dahulu. Jika gagal dan kebijakan keselamatan mengizinkan, provider publik `yt-dlp`/`gallery-dl` dapat dicoba sebagai fallback. Ketersediaan media bergantung pada izin akun, respons Instagram, dan dukungan provider.

Target dari `config/config.json`:

```bash
node src/cli.js target
```

Pemeriksaan:

```bash
node src/cli.js doctor
npm run check
npm test
```

## Upload video ke Instagram

**Perilaku default v1.10.0:** setiap video hasil download diproses menjadi MP4 ber-watermark `[logo] @xarvionex`, lalu file hasil edit diunggah ke feed akun yang sedang login. Setelah upload berhasil, file mentah dan file hasil edit sama-sama dihapus. Pastikan session benar dan gunakan hanya konten yang kamu miliki atau berizin untuk dipublikasikan. Tambahkan `--no-upload` untuk mengecualikan satu download.

CLI v1.10.0 menjalankan pipeline download → ambil caption/hashtag sumber → edit watermark → upload → hapus kedua file sementara. File yang diterbitkan adalah hasil edit, bukan file mentah.

Login terlebih dahulu:

```bash
node src/cli.js auth login
node src/cli.js auth status
```

Download. Secara default, setelah file video diunduh dan divalidasi, CLI membuat MP4 baru dengan watermark XARVIONEX, lalu mengunggah file hasil edit ke akun yang session-nya aktif:

```bash
node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/"
```

Setelah upload berhasil, file sumber/mentah dan file `*-xarvionex.mp4` sama-sama dihapus. Jika render atau upload gagal, kedua file tetap disimpan agar dapat dicoba lagi. Lewati auto-upload hanya untuk satu perintah:

```bash
node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/" --no-upload
```

Secara default, caption asli beserta hashtag dan line break dari postingan sumber diambil dari metadata Instagram/yt-dlp dan diteruskan utuh ke upload. Jika metadata tidak menyediakan caption, CLI menggunakan `publish.defaultCaption`. Kamu tetap dapat mengganti caption secara manual:

```bash
node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/" --caption "Caption video"
```

Perintah `upload` manual tetap memublikasikan file yang dipilih apa adanya (tanpa menjalankan branding otomatis). Pipeline watermark otomatis diterapkan pada video yang masuk melalui perintah `download`.

Upload file lokal secara langsung:

```bash
node src/cli.js upload "downloads/instagram/video.mp4" --caption "Caption video"
```

Cover JPEG khusus:

```bash
node src/cli.js upload "video.mp4" --caption "Caption" --cover "cover.jpg"
```

`--yes` melewati prompt konfirmasi dan hanya gunakan ketika kamu memang bermaksud memublikasikan video:

```bash
node src/cli.js upload "video.mp4" --caption "Caption" --yes
```

Pengaturan publikasi berada di `config/config.json`:

```json
"download": {
  "uploadAfterDownload": true
},
"publish": {
  "enabled": true,
  "confirmBeforeUpload": false,
  "maxFileSizeMB": 250,
  "autoConvertMp4": true,
  "coverFrameSecond": 1.0,
  "coverImagePath": "",
  "transcodeDelayMs": 7000,
  "defaultCaption": "",
  "preserveSourceCaption": true,
  "branding": {
    "enabled": true,
    "watermarkPath": "./assets/xarvionex-lockup.png",
    "fontPath": "./assets/fonts/SpaceGrotesk-SemiBold.ttf",
    "strokeWidthRelative": 0.01,
    "opacity": 0.5,
    "sizeRelative": 0.42,
    "marginRelative": 0.035,
    "deleteRawAfterUpload": true,
    "deleteEditedAfterUpload": true
  }
}
```

- `download.uploadAfterDownload=true` mengunggah setiap video hasil download secara otomatis setelah unduhan selesai. Mode otomatis tidak menunggu konfirmasi. Set `false` untuk menonaktifkannya; gunakan `--no-upload` untuk melewati satu perintah.
- `publish.enabled=false` menonaktifkan seluruh fungsi upload; download tetap tersimpan secara lokal lalu CLI melaporkan bahwa publikasi dinonaktifkan.
- `publish.autoConvertMp4=true` mengonversi video ke MP4/H.264 dan audio AAC (jika ada) bila format sumber tidak cocok.
- `publish.preserveSourceCaption=true` meneruskan caption asli termasuk hashtag ke postingan baru. Set `false` untuk menggunakan `publish.defaultCaption` sebagai gantinya. Opsi `--caption` pada perintah download selalu menjadi override manual.
- `publish.coverFrameSecond` menentukan detik yang diambil sebagai cover otomatis.
- `publish.coverImagePath` dapat menunjuk ke cover JPEG default. Opsi CLI `--cover` menggantikannya untuk satu proses.
- `publish.maxFileSizeMB` membatasi ukuran sebelum upload dan setelah konversi.
- `publish.branding.enabled` mengaktifkan editor watermark untuk video yang baru di-download.
- `publish.branding.watermarkPath` menunjuk ke file logo-watermark PNG transparan di folder `assets/`.
- `publish.branding.opacity=0.5` menetapkan opasitas 50%; `sizeRelative` (default 0.42) mengatur lebar lock-up satu baris; `marginRelative` mengatur jarak dari tepi.
- `publish.branding.deleteRawAfterUpload=true` menghapus video mentah setelah upload berhasil.
- `publish.branding.deleteEditedAfterUpload=true` menghapus MP4 hasil edit setelah upload berhasil. Kedua opsi penghapusan aktif secara default; ubah salah satunya ke `false` bila ingin mempertahankan file tersebut.
- Jika proses editing atau upload gagal, aplikasi tidak menghapus file sumber maupun hasil edit.

**Batasan:** publikasi menggunakan `instagram-private-api`, library tidak resmi yang meniru endpoint internal Instagram, bukan Instagram Graph API resmi. Instagram dapat mengubah endpoint, meminta verifikasi, atau menolak upload. Video feed memerlukan MP4 dengan H.264 dan audio AAC (atau tanpa audio); FFmpeg digunakan untuk menambahkan watermark, menyiapkan format dan cover. Jalankan hanya untuk video yang kamu miliki atau punya izin untuk dipublikasikan. Jangan mengunggah ulang konten orang lain tanpa izin. Proses publikasi bersifat nyata dan akan membuat postingan pada akun yang login.

## Konfigurasi session

```json
"session": {
  "enabled": true,
  "file": "./auth_ig/session.json",
  "autoRestore": true,
  "useForDownloads": true,
  "saveAfterRequests": true
}
```

- `enabled`: mengaktifkan fitur session.
- Username diminta saat login atau dapat diberikan melalui `IG_USERNAME` di file `.env`; aplikasi tidak menyimpan username hasil login ke file config yang dilacak Git.
- `file`: lokasi file session.
- `autoRestore`: izinkan operasi yang mendukung session memulihkannya otomatis.
- `useForDownloads`: gunakan session untuk mengambil metadata/media yang dapat diakses akun login.
- `saveAfterRequests`: simpan pembaruan state setelah request yang relevan.

Contoh mengubah config:

```bash
node src/cli.js config set download.quality '"720"'
node src/cli.js config set download.maxFileSizeMB 150
node src/cli.js config set safety.allowPrivateContent false
```

## Struktur

```text
nexora-instagram-cli/
├── assets/
│   ├── xarvionex-logo.png
│   ├── xarvionex-watermark.png
│   ├── xarvionex-lockup.png
│   └── fonts/
│       ├── SpaceGrotesk-SemiBold.ttf
│       └── SpaceGrotesk-OFL.txt
├── auth_ig/                 # dibuat saat login; tidak masuk Git
├── config/config.example.json  # template bawaan yang dilacak Git
├── config/config.json          # dibuat lokal; diabaikan Git
├── downloads/
├── python/
│   ├── auth_fallback.py
│   ├── requirements.txt
│   ├── nexora_instagram_auth/
│   └── tests/
├── src/
│   ├── cli.js
│   ├── instagram-publish-policy.js
│   ├── instagram-session.js
│   ├── instagram-media.js
│   ├── instagram-upload.js
│   ├── instagram-watermark.js
│   └── instagram-utils.js
├── tests/
│   ├── instagram-publish-policy.test.js
│   ├── instagram-utils.test.js
│   └── instagram-watermark.test.js
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

## Batas verifikasi build

Verifikasi v1.13.5: `npm run check` berhasil dan `npm test` lulus 75/75 unit test. Login serta publikasi langsung ke Instagram belum diuji secara live; jalankan `npm install`, `npm run check`, `npm test`, lalu `node src/cli.js doctor` pada perangkat target sebelum pemakaian.

## Perubahan v1.11.0 — hashtag video discovery autopilot

- Menambahkan perintah `autopilot` untuk mencari kandidat Instagram Reel dari daftar hashtag yang dikunci di `config/config.json`.
- Hashtag default: `#mechine #robotic #engine #ai #coding`; daftar dapat diganti tanpa mengubah source code.
- Query pencarian diarahkan ke URL `/reel/` saja. Setiap kandidat kemudian diperiksa memakai metadata `yt-dlp`; item yang tidak terverifikasi sebagai video, live, foto, atau URL non-Reel ditolak.
- Video yang lebih tua dari `discovery.maxAgeDays` dikecualikan. Kandidat terbaru diutamakan; view, like, komentar, dan kecepatan engagement dipakai sebagai skor pembeda (*trend proxy*) jika metadata tersedia.
- Maksimum kandidat per hashtag, usia maksimum, dan jumlah video per eksekusi dapat dikonfigurasi.
- URL yang telah berhasil melewati pipeline disimpan dalam `data/discovery-seen.json` agar tidak dipilih ulang pada eksekusi berikutnya.
- Kandidat terpilih mengikuti pipeline yang sudah ada: download → watermark XARVIONEX 50% → upload video + caption/hashtag sumber → hapus file mentah dan hasil edit setelah upload sukses.
- Autopilot hanya menjalankan publikasi otomatis jika `download.uploadAfterDownload=true` dan `publish.enabled=true`. Jika metadata video tidak dapat diverifikasi, tidak ada download atau upload.

Contoh:

```bash
node src/cli.js autopilot
# atau
npm run autopilot
```

Konfigurasi:

```json
"discovery": {
  "enabled": true,
  "hashtags": ["#mechine", "#robotic", "#engine", "#ai", "#coding"],
  "maxAgeDays": 30,
  "candidatesPerHashtag": 8,
  "maxPerRun": 1,
  "historyFile": "./data/discovery-seen.json"
}
```

**Batasan penting:** hasil pencarian berasal dari mesin pencari publik, bukan indeks internal atau daftar trending resmi Instagram. Karena itu, aplikasi tidak dapat menjamin seluruh video trending terjaring. `trendScore` adalah perkiraan berbasis metrik publik yang tersedia; jika Instagram/yt-dlp tidak menyediakan metrik atau tanggal, kandidat ditolak atau skor pembeda menjadi rendah. Untuk memakai fitur ini, `yt-dlp` harus terpasang dan akun Instagram harus sudah login. Gunakan hanya video yang kamu miliki atau memiliki izin untuk diunduh dan dipublikasikan ulang.


## Perubahan v1.12.0 — autonomous discovery dan jadwal posting berkelanjutan

Autopilot tidak lagi mengunggah setiap Reel segera setelah ditemukan. Video yang lolos verifikasi akan diunduh, diedit dengan watermark XARVIONEX, lalu dimasukkan ke antrean lokal. Upload dilakukan pada slot jadwal yang ditentukan.

### Tiga slot tetap per hari

Zona waktu default adalah `Asia/Jakarta` (WIB):

| Slot | Waktu posting | Jendela rekomendasi |
|---|---:|---:|
| Pagi | 09.00 | 09.00–11.00 |
| Siang | 12.00 | 12.00–14.00 |
| Sore/malam | 18.00 | 18.00–20.00 |

Maksimal satu video dijadwalkan pada setiap slot, sehingga paling banyak tiga posting per hari. Slot yang sudah dipesan oleh video dalam antrean atau sudah dipublikasikan tidak digunakan ulang. Jika seluruh slot hari ini terisi, video berikutnya otomatis dijadwalkan pada slot kosong berikutnya di hari selanjutnya. Antrean dapat terus memanjang tanpa mengubah tiga waktu tetap tersebut.

Setiap slot memiliki jendela aktif dua jam: 09.00–11.00, 12.00–14.00, dan 18.00–20.00. Jika terminal mulai aktif atau video selesai disiapkan di dalam jendela yang masih kosong, video dijadwalkan untuk diposting segera. Setelah jendela berakhir, sistem berpindah ke slot berikutnya. Ubah panjang jendela melalui `scheduler.windowMinutes`.

### Mode otonom

```bash
npm install
node src/cli.js auth status
npm run autopilot
```

`autopilot` berjalan terus selama proses terminal aktif. Ia menjalankan discovery saat mulai, memindai ulang setiap 15 menit, memeriksa jadwal upload setiap 30 detik, dan mengunggah pekerjaan ketika waktu slot tiba. Hentikan dengan `Ctrl+C`; antrean disimpan sebelum proses berhenti.

Perintah tambahan:

```bash
npm run autopilot:once                         # satu siklus discovery + proses slot yang sudah jatuh tempo
npm run queue                                  # tampilkan seluruh antrean
node src/cli.js queue ready                    # tampilkan job QUEUED yang siap dipilih
node src/cli.js queue upload-now <FULL_JOB_ID> --confirm
node src/cli.js autopilot --status
```

**Upload manual dari jadwal:** jalankan `queue ready`, salin UUID job berstatus `QUEUED`, lalu gunakan `queue upload-now <FULL_JOB_ID> --confirm`. Dari menu interaktif `Publishing Queue` → `Pilih job QUEUED lalu upload sekarang`, kamu juga dapat memasukkan nomor urut yang ditampilkan (misalnya `17`) atau UUID lengkap; nomor urut dipetakan ke UUID job pada daftar yang sama. Perintah ini memajukan satu job terpilih menjadi due sekarang; ia tidak mengganti URL, file, caption, atau jadwal yang tersimpan. `pending_approval`, `needs_review`, `uploading`, dan job yang sudah selesai tidak dapat dipilih.

Permintaan ditulis sebagai file mailbox atomik di `scheduler.manualPublishRequestDir`. Hanya proses Autopilot yang memegang `scheduler.lockFile` yang boleh mengubah publishing queue. Jika worker sudah aktif, permintaan menunggu polling worker berikutnya (default 30 detik, atau setelah operasi aktif selesai). Jika belum ada worker, CLI menjalankan satu siklus queue-only yang dibatasi ke UUID terpilih, sehingga job due lain tidak ikut dipublikasikan oleh perintah tersebut.

Aksi ini tetap menjalankan pemeriksaan Permission Gate, file/path/video, session, upload configuration, dan Instagram session mutex. Konfirmasi `--confirm` atau `PUBLISH NOW` berarti persetujuan eksplisit untuk publikasi nyata saat itu juga. Tidak ada bypass izin otomatis.

### Konfigurasi jadwal

```json
"scheduler": {
  "enabled": true,
  "timeZone": "Asia/Jakarta",
  "slots": ["09:00", "12:00", "18:00"],
  "windowMinutes": 120,
  "scanIntervalMinutes": 15,
  "pollIntervalSeconds": 30,
  "maxRetries": 5,
  "queueFile": "./data/publishing-queue.json",
  "lockFile": "./data/autopilot.lock",
  "manualPublishRequestDir": "./data/manual-publish-requests"
}
```

- `data/publishing-queue.json` menyimpan URL sumber, caption, hashtag, path file video mentah dan hasil edit, slot yang dipesan, status upload, jumlah percobaan, dan riwayat kegagalan. File queue dibuat lokal dengan permission terbatas dan tidak disertakan dalam ZIP rilis.
- Video disiapkan sebelum waktu posting: download → watermark → antrean. File mentah dan hasil edit dipertahankan selama menunggu jadwal.
- Setelah Instagram mengonfirmasi upload berhasil, kedua file dihapus mengikuti pengaturan `publish.branding.deleteRawAfterUpload` dan `publish.branding.deleteEditedAfterUpload`.
- Jika persiapan gagal sebelum request publikasi dimulai, file tidak dihapus dan job dicoba kembali pada slot kosong berikutnya sampai batas `maxRetries`. Jika request publikasi sudah dimulai tetapi hasilnya tidak terkonfirmasi, job langsung masuk `needs_review` untuk mencegah posting duplikat; file tetap dipertahankan.
- Jika proses mati ketika request upload sedang berlangsung, job ditandai `needs_review` saat aplikasi dijalankan kembali. Status Instagram perlu diperiksa sebelum mengulang agar tidak membuat posting duplikat.
- Jika terminal mati dan kembali aktif saat jendela slot yang sama masih terbuka, job dapat diproses segera. Jika seluruh jendela itu sudah lewat, job dipindahkan ke slot kosong berikutnya. Sistem tidak memborong semua jadwal yang terlewat dalam satu waktu.
- Lock file mencegah dua instance autopilot berjalan bersamaan. Riwayat URL hanya ditandai selesai setelah upload sukses.
- Permintaan upload-now tidak menulis queue dari proses CLI kedua. Worker pemegang lock yang menerapkan permintaan, menyimpan UUID request pada job sebelum mengarsipkannya, lalu memprioritaskan job tersebut. Jika upload gagal sebelum request publikasi dimulai, percobaan manual tidak diulang otomatis; job kembali ke jadwal standar. Jika Permission Gate menahan job, request manual dihapus saat job dipindahkan ke `pending_approval` agar approval berikutnya tidak memicu upload diam-diam.

**Verifikasi v1.13.7 sebelum penambahan fallback:** `npm run check` berhasil dan pengguna melaporkan 80/80 unit test Node lulus. Rilis v1.14.0 menambahkan CI Python 3.11/3.12/3.13 untuk tes offline; login dan upload nyata tetap memerlukan pengujian akun secara manual.

**Penting:** jadwal ini dijalankan oleh proses CLI lokal, bukan penjadwal cloud Instagram. Terminal/perangkat harus tetap hidup, terhubung ke internet, dan sesi Instagram harus masih valid agar posting dapat berlangsung pada waktunya. Jika perangkat dimatikan, antrean tetap ada dan akan disusun ulang pada saat autopilot dijalankan kembali. Rekomendasi jam 09.00, 12.00, dan 18.00 mengikuti jendela waktu yang disampaikan pengguna; itu bukan jaminan engagement untuk setiap akun.


## Sumber discovery tambahan: Instagram Saved Reels

Autopilot dapat membaca Reel yang sudah disimpan oleh akun Instagram yang terautentikasi. Sumber ini berjalan berdampingan dengan pencarian hashtag; ia bukan pengganti atau mesin pencari publik.

Pembacaan menggunakan sesi Python instagrapi yang sudah tersimpan dan koleksi ALL_MEDIA_AUTO_COLLECTION bila tersedia. Metadata saja yang dibaca: URL, shortcode, caption, kreator, tanggal, dan metrik yang disediakan Instagram. Jika koleksi semua-simpanan tidak tersedia, adapter memeriksa paling banyak 10 koleksi bertipe MEDIA, dengan batas total item yang dikonfigurasi.

Konfigurasi:

~~~json
"discovery": {
  "savedReels": {
    "enabled": true,
    "limit": 20
  }
}
~~~

limit dibatasi 1–50 item per siklus. Set enabled ke false untuk mematikan sumber tersebut. Kandidat dari Saved Reels melewati deduplikasi URL, pemeriksaan tanggal, batas usia, dan permission gate per Reel yang sama dengan hasil hashtag. Menyimpan Reel ke koleksi pribadi tidak dianggap sebagai izin download, pengeditan, watermark, atau repost. Tanpa izin eksplisit yang valid, media tidak diunduh.

Operasi Python metadata-only dapat diuji terpisah:

~~~bash
.venv/bin/python python/auth_fallback.py list-saved-reels --limit 20
~~~

Perintah ini hanya membaca koleksi dan metadata; tidak mengunduh atau memublikasikan media. Autopilot dry-run tetap tidak menjalankan worker upload.


## Terminal logging and background diagnostics

NEXORA CLI formats tagged terminal output with ANSI true-color 24-bit accents and a restrained spectrum gradient on stage labels. Color is enabled automatically on interactive terminals; set `NO_COLOR=1` to disable it or `FORCE_COLOR=1` to force it. The CLI prints a run identifier, command summary, Python child-process start/exit events, and final process duration/exit status. Sensitive option values are masked in command summaries.

When NEXORA is launched by Ocarliz Bot, the bot assigns a run ID and streams every complete stdout/stderr line from the NEXORA child process into the Ocarliz terminal logger in real time. The same output remains available for the WhatsApp command response. Logs include run correlation, stream, timeout, exit code, signal, and duration. ANSI/terminal control sequences and credential-like assignments are sanitized before being forwarded.

This logging layer does not change discovery, permission checks, queue approval, dry-run behavior, or Instagram publishing policy.

## Remote control API untuk integrasi Ocarliz

NEXORA menyediakan API lokal untuk menerima perintah terpilih dari perangkat Ocarliz. Listener **hanya bind ke `127.0.0.1`**. Untuk akses lintas perangkat, gunakan tunnel HTTPS tepercaya yang memiliki kontrol akses; jangan bind server ke `0.0.0.0` atau membuka port ini langsung ke internet.

Buat token privat minimal 32 byte, simpan hanya di `.env`, lalu jalankan server:

```bash
openssl rand -hex 32
# Masukkan hasilnya ke NEXORA_REMOTE_CONTROL_TOKEN di .env
npm run remote-control:server
```

Port default adalah `8787`; dapat diubah melalui `NEXORA_REMOTE_CONTROL_PORT`. Contoh pemeriksaan health (token tidak boleh dimasukkan ke URL atau log):

```bash
curl -H "Authorization: Bearer $NEXORA_REMOTE_CONTROL_TOKEN" \
  http://127.0.0.1:8787/v1/health
```

API menggunakan bearer token, batas ukuran request, rate limiting, antrean job terbatas, output yang dibatasi dan disanitasi, serta allowlist tindakan tetap. API tidak menerima perintah shell atau argumen CLI bebas. Tindakan yang tersedia meliputi status, doctor, auth/permission/queue status, Permission Gate enable/disable, Autopilot status, dry-run sekali, dan live sekali.

**Peringatan operasi:** tindakan `permission.disable` melewati pemeriksaan izin per-Reel lokal sesuai owner override yang sudah ada, sedangkan `autopilot.live-once` dapat memublikasikan job yang memenuhi syarat. Gunakan hanya untuk konten milik sendiri atau yang sudah memiliki izin publikasi. Menonaktifkan gate bukan bukti persetujuan kreator. Setiap penggunaan bypass tetap dicatat oleh audit lokal NEXORA.

## License

NEXORA source code is licensed under the MIT License. See [LICENSE](./LICENSE). The `private: true` package flag prevents accidental npm publishing; local Git/submodule integration remains supported.


## IDLE MODE dan pemeriksaan Saved Reels manual

### IDLE MODE
Jalankan terminal tetap terbuka tanpa menjalankan polling Instagram, hashtag discovery, Saved Reels watcher, queue worker, atau upload:

```bash
npm run autopilot:idle
# atau
node src/cli.js autopilot --idle
```

Prompt IDLE menerima:
- `refresh-reels` — membaca daftar Saved Reels sekarang (read-only).
- `status` — melihat queue dan slot lokal tanpa request Instagram.
- `help` — melihat perintah.
- `exit` — keluar dari IDLE MODE.

IDLE MODE tidak menjalankan scheduler. Job yang sudah dijadwalkan tidak akan dipublikasikan sampai worker LIVE dijalankan lagi. Gunakan Ctrl+C atau `exit` untuk keluar.

### Refresh Saved Reels satu kali

```bash
node src/cli.js saved-reels refresh
```

Perintah ini mengambil snapshot daftar Saved Reels akun yang sedang terautentikasi, menampilkan username kreator, tanggal, caption/judul, dan URL. Ini hanya pembacaan metadata: tidak mengubah baseline watcher, tidak mengubah queue, tidak mengunduh media, dan tidak mengunggah konten. Alias subcommand: `check` dan `list`. Jika Global Account Safety Guard sedang aktif, perintah manual ini juga ditahan sampai jeda berakhir atau akun diperiksa.

### Persiapan konten sebelum slot posting (H-3)
Autopilot LIVE berkelanjutan tidak lagi menjalankan discovery hashtag setiap 15 menit atau Saved Reels watcher setiap 60 detik. Sebagai gantinya, seluruh pipeline persiapan dijalankan satu kali tiga jam sebelum masing-masing slot publikasi. Dengan slot default 09:00, 12:00, dan 18:00 Asia/Jakarta, waktu persiapannya adalah 06:00, 09:00, dan 15:00.

Pada setiap siklus H-3, NEXORA menjalankan urutan Hashtag Discovery dan pencarian Reels, pemeriksaan Saved Reels, metadata dan relevansi, Permission Gate, download, watermark, kemudian membuat satu job untuk slot target tersebut. Media disiapkan sebelum waktunya; Publisher tidak boleh mengirimnya sebelum `scheduledAt` dan jendela slot yang berlaku. Maksimal satu job disiapkan untuk satu slot normal agar satu slot tidak menerima beberapa postingan.

Jika terminal baru diaktifkan setelah waktu H-3 tetapi sebelum slot publikasi dimulai, persiapan yang belum tercatat dijalankan segera. Jika slot sudah dimulai, NEXORA tidak melakukan persiapan terlambat untuk slot tersebut. Status siklus disimpan di `data/preparation-cycles.json`; status `running` yang terputus dapat dilanjutkan dengan pemeriksaan job target agar tidak membuat duplikat. Siklus `prepared`, `empty`, `failed`, atau `skipped_existing` tidak diulang pada slot yang sama. Saved Reels diperiksa di dalam siklus H-3, bukan lewat polling independen 60 detik.

Kedua sumber tetap memiliki penanganan error independen: kegagalan pencarian publik tidak otomatis memblokir Saved Reels. Error prasyarat pipeline bersama tetap menghentikan siklus. Sinyal account/session seperti HTTP 429/rate limit, challenge/checkpoint, login/session invalid, atau kerusakan Session Mutex mengaktifkan Global Account Safety Guard dan menahan request/upload. Jeda disimpan di `data/instagram-account-safety.json`; file hanya berisi kategori, sumber, dan timestamp, bukan cookie, token, atau kredensial. Jika file safety rusak atau tidak aman, Autopilot gagal tertutup dan tidak menghapus file tersebut. Perintah manual `saved-reels refresh` juga menghormati jeda aktif.

### Daily publishing cap and missed-schedule recovery

- Autopilot missed-schedule recovery processes eligible overdue `QUEUED` jobs immediately, oldest scheduled slot first; future jobs and `pending_approval`/`needs_review` jobs remain excluded.
- A persistent daily publishing ledger enforces a global maximum of `scheduler.dailyPublishLimit` Instagram publication attempts per calendar day in `scheduler.timeZone`. The default is **5 per Asia/Jakarta day** and applies across scheduled queue jobs, backlog recovery, manual queue drains, and direct download auto-upload.
- The quota reservation is persisted immediately before the Instagram upload request. Failed or ambiguous upload attempts conservatively consume a daily slot to prevent duplicate retries from exceeding the cap. A corrupted or unreadable ledger fails closed.
- Once the daily limit is reached, remaining queue jobs are retained and left for a later day; the quota resets at local midnight. The queue worker stops before starting another upload.
- Legacy jobs rescheduled by older versions are migrated using their oldest `slotHistory` entry into durable backlog metadata. No queue records or media files are deleted by migration.
- Queue reconciliation compares each job URL with the durable uploaded history. A history match marks the job `published`; a queue record already confirmed `published` restores a missing history entry. Ambiguous `uploading`/`needs_review` jobs without local confirmation remain held for manual inspection; reconciliation does not guess from an HTTP error.
- Backlog recovery retains its minimum **5-minute pause after each upload attempt finishes**. The next job's cooldown is persisted so a terminal restart cannot erase the gap. The first eligible backlog attempt can start immediately. The pause does not override the daily cap or independent account-safety controls.
- Configure `scheduler.dailyPublishLimit` in `config/config.json`; values must be integers from 1 through 100. If the key is absent in an older config, the default is 5. Configure `scheduler.prepareLeadMinutes` (default 180) and `scheduler.preparationStateFile` to change the H-3 preparation lead time and state path; legacy configs fall back to the defaults.
