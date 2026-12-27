# Laporan staf dan customer

Container `people` membaca kamera lewat relay go2rtc dan mengirim angka laporan ke backend CCTV. MKR menampilkannya di
Laporan > Staf CCTV (`/reports/cctv/staf`), khusus Owner.

| Laporan | Cara hitung | Yang perlu disiapkan |
|---|---|---|
| Wajah staf | Wajah yang sama terus terlihat lebih dari 2 jam (jeda maksimal 30 menit) muncul di MKR untuk diberi nama | Wajah selebar minimal 40 piksel di gambar |
| Customer dilayani | Admin bernama berdekatan dengan orang yang bukan staf minimal 15 detik, di mana pun di gambar | Admin sudah diberi nama dan bagian Admin |
| Waktu menganggur | Tim packing terlihat tetapi hampir tidak bergerak minimal 3 menit | Bagian Packing, atau zona "Area packing yang terlihat" |
| Melihat toko | Orang yang bukan staf berhenti di zona "Depan toko" lebih dari 5 detik | Zona "Depan toko" |
| Staf terlihat di kamera | Kapan dan di kamera mana staf bernama terlihat. Catatan ditutup setelah 5 menit tidak terlihat | Tidak ada |
| Foto toko dan nota | Satu foto per kamera pada jam pertama dan 10 menit terakhir jam kerja, plus saat minimal 4 orang selain staf terlihat (paling sering sekali per 30 menit). Foto ramai dibandingkan dengan nota SLM dari 10 menit sebelum sampai 20 menit sesudahnya | Tidak ada |

Batasnya:

- Admin yang wajahnya belum terbaca pada satu kunjungan tidak dihitung melayani.
- Orang yang tidak terlihat kamera tidak dihitung menganggur maupun bekerja.
- Orang yang sama dihitung sekali per 30 menit bila wajahnya terbaca; tanpa wajah, orang yang kembali bisa terhitung lagi.
- Arah pandangan mata tidak diperiksa. "Melihat toko" berarti berhenti di depan toko.

## Data wajah

- Wajah yang belum dikenal hanya ada di RAM container dan hilang 3 jam setelah terakhir terlihat atau saat container berhenti.
- Setelah 2 jam, contoh wajah dan satu potongan foto disimpan sebagai calon staf. Tanpa nama, keduanya dihapus setelah 7 hari.
- "Hapus" di MKR menghapus wajah, foto, dan catatan orang itu.
- Di foto toko, kepala tiap orang yang terdeteksi disamarkan sebelum foto dikirim dari container. Orang yang tidak terdeteksi, misalnya yang sangat jauh, tidak ikut disamarkan. Foto dihapus setelah 30 hari (`CCTV_SHOP_PHOTO_RETENTION_DAYS`).
- Warna pakaian hanya dipakai di RAM untuk membedakan orang yang berpapasan. Nama staf tetap hanya berasal dari wajah.
- Model YuNet (MIT) dan SFace (Apache-2.0) diunduh sekali dari OpenCV Zoo dan diperiksa sidik jarinya.

## Mematikan

Isi `CCTV_PEOPLE_ENABLED=false` di `.env`, lalu `docker compose up -d people`. Scan QR tidak terpengaruh.
