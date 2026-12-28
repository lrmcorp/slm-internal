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
| Kecepatan packing | Label nota yang terbaca saat hanya satu staf packing bernama terlihat di kamera itu dihitung sebagai paketnya. Kecepatan adalah nilai tengah jeda antar paketnya; jeda lebih dari 1 jam tidak ikut | Bagian Packing diberi nama, minimal 3 paket |
| Barang di nota | Barang yang paling sering muncul di nota SLM pada tanggal itu | Tidak ada |
| Foto toko dan nota | Satu foto per kamera pada jam pertama dan 10 menit terakhir jam kerja, plus saat minimal 4 orang selain staf terlihat (paling sering sekali per 30 menit). Foto ramai dibandingkan dengan nota SLM dari 10 menit sebelum sampai 20 menit sesudahnya | Tidak ada |

Batasnya:

- Admin yang wajahnya belum terbaca pada satu kunjungan tidak dihitung melayani.
- Orang yang tidak terlihat kamera tidak dihitung menganggur maupun bekerja.
- Orang yang sama dihitung sekali per 30 menit bila wajahnya terbaca; tanpa wajah, orang yang kembali bisa terhitung lagi.
- Kecepatan packing belum memisahkan waktu mengisi, menutup dus, dan menjahit karung. Satu nota dihitung satu paket walau terdiri dari beberapa karung.
- Isi percakapan tidak dibaca, baik dari suara maupun gerak bibir.
- Arah pandangan mata tidak diperiksa. "Melihat toko" berarti berhenti di depan toko.

## Notifikasi

Owner menerima ringkasan pukul 11.00, 15.00, dan 19.10 WIB (`cctv:people-daily`). Laporan pukul 11.00 dan 15.00 tetap dikirim
saat kamera tidak mengirim data, supaya kamera yang mati ketahuan. Tanpa data kamera dan tanpa nota, MKR menganggap toko tutup dan tidak mengirim apa pun.

## Memakai semua kanal DVR

1. Jalankan workflow **CCTV · Setel env** dengan isian `1-16`, atau isi `CCTV_CHANNELS=1-16` di `.env` lalu `docker compose up -d`. Workflow mengukur beban dan mengembalikan setelan lama kalau scan QR terganggu. Alamat DVR dan kata sandinya mengikuti kamera yang sudah ada.
2. Kamera baru muncul di dashboard sebagai "Camera 1" dan seterusnya. Laporan Staf CCTV di MKR menyebut kanal yang belum mengirim gambar; keluarkan kanal kosong dari `CCTV_CHANNELS`.
3. Gambar zona "Depan toko" dan "Area packing yang terlihat" hanya di kamera yang memerlukannya.

Kamera sepi hanya dibaca dari stream kecil. Stream utama dibuka di kamera yang sedang ada orangnya, paling banyak 6 bersamaan.
Pemeriksaan diperjarang sendiri bila CPU melewati 13% satu inti, dan container dibatasi keras 16%. Bersama relay video, 16 kanal ramai tetap di bawah 20% satu inti. Akibatnya, makin banyak kamera ramai, makin banyak customer yang tidak terhitung.
Kamera tambahan ini tidak ikut pemeriksaan "kamera offline" dan deteksi fraud, yang tetap berjalan di `CCTV_CAMERA_IDS`.

## Nama yang diragukan

Nama staf dilepas saat dua orang berpapasan dan pakaiannya tidak cukup berbeda, lalu dipasang lagi setelah wajahnya terbaca.
Hitungan customer yang sedang berjalan tidak terputus selama itu, asalkan namanya pasti setidaknya selama setengah batas waktu.

## Data wajah

- Wajah yang belum dikenal hanya ada di RAM container dan hilang 3 jam setelah terakhir terlihat atau saat container berhenti.
- Setelah 2 jam, contoh wajah dan satu potongan foto disimpan sebagai calon staf. Tanpa nama, keduanya dihapus setelah 7 hari.
- "Hapus" di MKR menghapus wajah, foto, dan catatan orang itu.
- Di foto toko, kepala tiap orang yang terdeteksi disamarkan sebelum foto dikirim dari container. Orang yang tidak terdeteksi, misalnya yang sangat jauh, tidak ikut disamarkan. Foto dihapus setelah 30 hari (`CCTV_SHOP_PHOTO_RETENTION_DAYS`).
- Warna pakaian hanya dipakai di RAM untuk membedakan orang yang berpapasan. Nama staf tetap hanya berasal dari wajah.
- Model YuNet (MIT) dan SFace (Apache-2.0) diunduh sekali dari OpenCV Zoo dan diperiksa sidik jarinya.

## Mematikan

Isi `CCTV_PEOPLE_ENABLED=false` di `.env`, lalu `docker compose up -d people`. Scan QR tidak terpengaruh.
