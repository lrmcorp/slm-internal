# Aplikasi Android SLM dan ANKJY

Satu kode untuk beberapa instance. Pilih brand saat build dengan `-Pbrand=...`:

| Brand | applicationId | Nama | Alamat | APK |
|---|---|---|---|---|
| `slm` (bawaan) | `id.playgo.slm` | SLM | https://mkr.lrmslm.com | `public/downloads/slm-android.apk` |
| `ankjy` | `id.playgo.ankjy` | ANKJY | https://ankjy.lrmslm.com (ankjy.net tetap dibuka di aplikasi) | `public/downloads/ankjy-android.apk` |

Nama dan ikon tiap brand ada di `app/src/brand/<brand>/res`; versi dan alamat di `app/build.gradle`.

APK ini membuka web SLM (`https://mkr.lrmslm.com`) di dalam aplikasi, jadi semua fitur dan hak akses sama dengan versi web dan otomatis ikut setiap update server. Tidak perlu build ulang APK ketika web berubah.

Yang ditangani khusus di Android:
- Tombol **Cetak** (`window.print()`) → dialog print Android (printer Wi-Fi / PDF).
- **Cetak thermal** (link `rawbt:`) → aplikasi RawBT. Bila RawBT belum terpasang, Play Store dibuka.
- **Foto bukti DO / upload gambar** → kamera atau galeri; kamera langsung meminta izin kamera.
- **Unduhan** (Excel, gambar, file dari tombol unduh) → folder Download.
- Link WhatsApp, telepon, dan situs lain → dibuka di aplikasinya masing-masing.
- Login tetap tersimpan; tombol Kembali HP = kembali ke halaman sebelumnya.

## Pasang di HP
1. Buka `https://mkr.lrmslm.com/downloads/slm-android.apk` di HP Android (atau tombol "Unduh aplikasi Android SLM" di halaman login).
2. Izinkan "Pasang dari sumber ini" bila diminta, lalu pasang.
3. Untuk cetak thermal, pasang juga aplikasi **RawBT** dari Play Store.

## Build ulang
Butuh JDK 17+ dan Android SDK (platform 35, build-tools 35).

1. Taruh kunci tanda tangan di `android/keystore/` (`slm-release.jks` dan `keystore.properties`). Kunci **tidak** disimpan di repo; minta salinannya ke pemilik.
2. Build:

```bash
cd android
./gradlew assembleRelease
cp app/build/outputs/apk/release/app-release.apk ../public/downloads/slm-android.apk
```

ANKJY: `./gradlew assembleRelease -Pbrand=ankjy` lalu salin ke `../public/downloads/ankjy-android.apk`.
Alamat web lain: `./gradlew assembleRelease -PslmUrl=https://alamat-lain`.

**Kunci rilis ANKJY (sejak 10 Nov 2026, versi 1.0):** terpisah dari kunci SLM, letakkan di `android/keystore/ankjy/` (`ankjy-release.jks` dan `keystore.properties`). Simpan cadangannya di VPS `/root/android-keystore/ankjy/`. Tanpa kunci ini, update ANKJY berikutnya tidak bisa dipasang di atas versi 1.0.
Naikkan `versionCode`/`versionName` di `app/build.gradle` setiap rilis baru. Domain lama yang dialihkan ke domain baru ditulis di `oldHosts` per brand supaya tetap terbuka di dalam aplikasi.

Riwayat: ANKJY 1.1 (13 Nov 2026) membuka ankjy.lrmslm.com; SLM 2.1 (13 Nov 2026) membuka slm.lrmslm.com; SLM 2.2 (13 Nov 2026) ikon logo baru dan warna hijau zaitun; SLM 2.3/2.4 (13 Nov 2026) membuka mkr.lrmslm.com; sejak 2.4 hanya domain itu yang dimuat di dalam aplikasi.

**Kunci rilis SLM v3 (sejak 13 Nov 2026, versi 2.1):** kunci baru, terpisah dari kunci v2 di VPS. Letakkan di `android/keystore/slm/` (`slm-release.jks` dan `keystore.properties`) dan simpan cadangannya di VPS `/root/android-keystore/slm/`. HP yang memasang SLM 2.0 harus menghapus aplikasi lama dulu (sekali saja); rilis berikutnya wajib memakai kunci v3 ini supaya bisa dipasang sebagai update.

**Kunci rilis v2 (sejak 8 Nov 2026, versi 2.0):** disimpan di VPS `/root/android-keystore/` (hanya root). Build ulang di VPS: `/root/build-apk.sh` (container JDK 17 + Android SDK, Gradle dari mirror Tencent dengan checksum resmi). Versi 1.0 memakai kunci lama developer, jadi HP yang masih memasang versi 1.0 harus menghapus aplikasi lama dulu.

Kunci yang sama wajib dipakai untuk setiap rilis agar APK baru bisa dipasang sebagai update. Bila kunci hilang, aplikasi lama harus dihapus dulu sebelum memasang APK baru. Tanpa folder `keystore/`, build memakai kunci debug (hanya untuk uji).

**Notifikasi bank (sejak SLM 2.5):** aplikasi membaca notifikasi myBCA dan BCA mobile (`BankNotificationListener`) setelah Owner menekan "Hubungkan HP ini" di halaman Uang Masuk Bank dan mengizinkan Akses notifikasi. Notifikasi aplikasi lain diabaikan; OTP/PIN dan teks tanpa nominal tidak dikirim. Antrean disimpan di HP sampai terkirim ke `/api/bank-notifications/ingest`. Build rilis: workflow "SLM · Build APK Android (di VPS)" memakai kunci di VPS dan menolak APK yang tanda tangannya beda dengan APK lama.

**Kunci rilis SLM sejak 2.5 (28 Des 2026):** kunci v3 hilang (tidak pernah tersalin ke VPS). Atas persetujuan pemilik, SLM 2.5 memakai kunci yang ada di VPS, sekarang disimpan sebagai kunci tetap di `/root/android-keystore/slm/` (sidik jari SHA-256 `481c062e…f86c36`). HP dengan SLM 2.1–2.4 harus menghapus aplikasi lama sekali sebelum memasang 2.5. Rilis berikutnya: workflow "SLM · Build APK Android (di VPS)" tanpa centang ganti kunci.

**Dua file unduhan (28 Des 2026):** Google Play Protect memblokir pemasangan APK dari luar Play Store yang meminta akses notifikasi. Karena itu `/downloads/slm-android.apk` kembali ke SLM 2.4 (kunci v3, tanpa pembaca notifikasi) untuk HP staf, dan SLM 2.5 dengan pembaca notifikasi ada di `/downloads/slm-bank-android.apk`, hanya untuk HP penerima notifikasi bank (Play Protect dimatikan sementara saat memasang).
