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
- GitHub Actions run [#49782032271](https://github.com/razzaqinspires/nexora-instagram-cli/actions/runs/49782032271) pada commit kode `f0ce5180eb70fb0262d32d446c39172317c6d51e` selesai sukses.
- Node 20: 119/119 tes lulus, 0 gagal; Node 22: 119/119 tes lulus, 0 gagal.
- `npm run check`, `npm audit --audit-level=moderate`, dan diagnosis autentikasi offline lulus pada kedua versi Node.
- Python 3.11, 3.12, dan 3.13: compile, offline tests, dan `pip check` lulus.
- Tes integrasi CLI dry-run membuktikan job queued yang sudah due tetap queued, attempts tetap 0, dan file fixture tetap tersimpan.
- Commit dokumentasi yang memperbarui catatan setelah CI: `401df66c0a3817ad938ffad8799a015a60b6ee03`; pembaruan dokumen terakhir hanya menyelaraskan PROJECT_STATE.md.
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
