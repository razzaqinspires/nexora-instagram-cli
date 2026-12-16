# NEXORA Instagram CLI — Project State

Terakhir diperbarui: 16 Desember 2026  
Zona waktu: Asia/Jakarta

## Repository
- Repository: https://github.com/razzaqinspires/nexora-instagram-cli
- Branch kerja: `feature/watermark-space-grotesk-circle`
- Base sebelum perubahan: `75ab0129aa076f049e6c81d8def65de65bb612b7`
- Commit implementasi dan CI terverifikasi: `f0ce5180eb70fb0262d32d446c39172317c6d51e`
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
- CI helper mode sebelumnya lulus: 118/118 tes, 0 gagal pada Node 20 dan 22; matrix Python 3.11–3.13 lulus.
- CI baru untuk integration test tambahan harus diperiksa pada PR #3 sebelum fitur dinyatakan lulus.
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
