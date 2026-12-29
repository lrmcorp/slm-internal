# Prompt: Notifikasi Bank → Sistem (patokan: fitur "HP Notifikasi Bank" di SLM/MKR)

Dokumen ini berisi dua prompt siap tempel:

- **Prompt A**: memasang fitur yang sama di usaha/aplikasi lain (MJ, ANKJY, atau aplikasi baru).
- **Prompt B**: versi iPhone.

Keduanya memakai fitur yang sudah berjalan di repo `lrmcorp/slm-internal` sebagai patokan. Tempel salah satu prompt ke sesi Claude Code yang punya akses ke repo tujuan **dan** ke `lrmcorp/slm-internal`.

---

## Prompt A — Pasang "HP Notifikasi Bank" di usaha lain

```text
TUJUAN
Pasang fitur "HP Notifikasi Bank" di aplikasi <NAMA APLIKASI / REPO TUJUAN>, meniru fitur yang
sudah berjalan di repo lrmcorp/slm-internal (aplikasi SLM/MKR). Hasil akhirnya: setiap ada uang
masuk ke rekening bank, HP Android khusus meneruskan notifikasi bank itu ke sistem, sistem
mencocokkannya dengan nota penjualan, Admin mengonfirmasi, dan tim packing tahu barang bisa dikirim.
Pemilik tidak perlu lagi membuka mutasi satu per satu.

BACA DULU (patokan, jangan ditulis ulang dari nol; salin lalu sesuaikan)
Di lrmcorp/slm-internal:
- Android (pembaca dan pengirim notifikasi):
  android/app/src/main/java/id/playgo/slm/BankNotificationListener.java
  android/app/src/main/java/id/playgo/slm/BankSender.java
  android/app/src/main/java/id/playgo/slm/MainActivity.java   (kelas Bridge: setBankToken,
    openNotificationAccess, openStockAppInfo, bankStatus)
  android/app/src/main/AndroidManifest.xml, android/app/build.gradle (brand, versi)
- Server:
  lib/bankNotifications/parse.ts    (daftar aplikasi bank, baca nominal, arah uang, nama pengirim)
  lib/bankNotifications/match.ts    (aturan cocok: nominal sama, jendela waktu)
  lib/bankNotifications/store.ts    (simpan, cocokkan, konfirmasi, bukti bayar, daftar)
  app/api/bank-notifications/**     (ingest, self-link, devices, confirm-paid, publish-draft,
                                     proof, proof/review)
  lib/sales/publishDraft.ts
- Halaman:
  app/hp-bank/page.tsx, components/bankNotifications/BankNotificationActions.tsx,
  app/pembayaran/page.tsx, halaman Uang Masuk Bank (Owner), tab Siap Dikirim di Delivery Order
- Akses: lib/auth/roles.ts (peran HP_BANK), proxy.ts (kunci HP_BANK ke /hp-bank)
- Push: lib/push/notify.ts, lib/push/config.ts
- Tes: tests/bankNotifications.test.ts, tests/hpBankRole.test.ts, tests/pushPaymentVerified.test.ts
- Build APK: .github/workflows/slm-android-apk.yml
- Prisma: model BankNotificationDevice, BankNotification, PaymentProof dan migrasinya
Baca juga CLAUDE.md di repo tujuan sebelum mengubah apa pun, dan ikuti aturannya.

CARA KERJA YANG HARUS SAMA
1. HP Android khusus ("HP bank") memasang aplikasi dan login dengan akun peran HP Notifikasi Bank.
   Akun ini hanya bisa membuka satu halaman hampir kosong: tombol "Hubungkan HP ini", tombol
   "Buka izin notifikasi", dan Keluar. Semua halaman dan API lain ditolak. Akun ini tetap login
   (tanpa batas jam kecuali hari Minggu) dan langsung masuk ke halaman kosong itu.
2. "Hubungkan HP ini" membuat token khusus per HP. Server hanya menyimpan hash token. Owner bisa
   mencabut tiap HP dengan satu tombol.
3. Aplikasi memakai NotificationListenerService. Hanya notifikasi dari paket aplikasi bank yang
   terdaftar yang dibaca; aplikasi lain langsung diabaikan di HP dan tidak dikirim.
   Paket BCA: com.bca.mybca.omni.android (myBCA) dan com.bca (BCA mobile).
4. Yang dikirim: nama paket, judul, teks, jam notifikasi. Dikirim lewat HTTPS langsung ke server
   sendiri dengan Authorization: Bearer <token>. Ada antrean di HP untuk kirim ulang saat gagal.
5. Server hanya menyimpan notifikasi UANG MASUK yang jelas. Untuk BCA, wajib ada kata "Pemasukan".
   Contoh teks asli: "Financial Diary: Pemasukan sebesar IDR 1,140,000.00 dari **NI ****ANI di
   kategori Transfer Rekening." (myBCA memakai judul "Catatan Finansial"). "Pengeluaran", OTP, PIN,
   kata sandi, dan teks tanpa nominal tidak pernah disimpan. Notifikasi ganda hanya dicatat sekali.
6. Pencocokan: nominal uang masuk sama persis dengan total nota Transfer/QRIS, termasuk draft,
   yang dibuat dari 12 jam sebelum sampai 2 jam sesudah uang masuk.
   - Tepat satu nota cocok → status "cocok".
   - Tidak ada atau lebih dari satu → "perlu_dicek"; Owner memasangkan manual atau menandai
     "Bukan penjualan".
   Status ini hanya penanda. Pembayaran, jurnal, dan stok tidak diubah.
7. Menu "Pembayaran" (Admin dan Owner), dua tab:
   - Sudah dibayar: satu baris per customer dengan nominal; tombol Konfirmasi. Untuk draft,
     tombolnya Publish (draft jadi nota final dan otomatis terkonfirmasi). Setelah konfirmasi,
     baris hilang. Ada angka merah di menu untuk yang belum dikonfirmasi.
   - Belum dibayar: nota TF/QRIS 7 hari terakhir yang belum ada uang masuknya. Admin bisa
     "Upload bukti"; Owner menekan Setujui atau Tolak. Setujui = dianggap dibayar dan dikonfirmasi.
8. Setelah konfirmasi: push ke tim packing dan nota muncul di tab "Siap Dikirim" di Delivery Order.
   Tim packing tidak melihat rupiah. Admin boleh melihat rupiah di halaman Pembayaran.
9. Push: Admin saat uang masuk terverifikasi; packing saat siap dikirim; Owner saat ada bukti
   bayar yang perlu dicek. Isi push tanpa nominal.
10. Teks asli notifikasi dihapus otomatis setelah 90 hari; nominal, jam, dan nota pasangannya tetap.

PELAJARAN DARI PEMASANGAN PERTAMA (wajib ditangani sejak awal)
- Aplikasi harus menyambungkan ulang pembaca sendiri: panggil requestRebind di
  onListenerDisconnected dan setiap aplikasi dibuka (onResume). HP sering memutusnya diam-diam.
- Di onListenerConnected, kirim juga notifikasi bank yang masih ada di layar notifikasi
  (getActiveNotifications). Server membuang duplikat, jadi aman.
- Aplikasi mengirim "ping" tanpa data saat tersambung, dan server mencatat lastSeenAt pada setiap
  panggilan yang lolos autentikasi. Tanpa ini mustahil membedakan "HP tidak mengirim" dari
  "server menolak".
- Halaman HP bank menampilkan tiga baris status kecil (jam saja, tanpa nominal): pembaca aktif
  atau mati, notifikasi bank terakhir terbaca, terakhir terkirim dan status server.
- Android 13 ke atas mengunci izin akses notifikasi untuk aplikasi yang dipasang di luar Play
  Store ("Controlled by Restricted Setting"). Cara buka: ketuk saklar abu sampai muncul pesan
  "App was denied access", lalu App info → titik tiga → Allow restricted settings. Di Xiaomi
  (HyperOS) menu itu tersembunyi, jadi aplikasi menyediakan tombol "SLM abu? Buka info aplikasi"
  yang membuka halaman info aplikasi bawaan Android (lihat openStockAppInfo). Tulis panduan ini
  di halaman HP bank.
- Di Xiaomi juga perlu: Autostart menyala, Battery saver "No restrictions", dan "Pause app
  activity if unused" mati.
- Kunci tanda tangan APK disimpan hanya di VPS (/root/android-keystore/<brand>/). Build memakai
  workflow yang menolak APK bila tanda tangannya beda dari APK yang sudah terbit, supaya update
  bisa dipasang tanpa copot aplikasi. Jangan pernah membuat kunci baru diam-diam.
- Tiap brand punya applicationId dan URL sendiri di android/app/build.gradle. Untuk usaha lain,
  tambah brand baru; jangan pakai ulang applicationId yang sama.
- Cloudflare tidak memblokir kiriman dari aplikasi; tidak perlu aturan khusus.

BATASAN KERAS
- Jangan cetak, ubah, atau commit isi .env, secrets, token, kata sandi, atau file kunci. Jangan
  minta pemilik menempelkan rahasia di chat.
- Kalau repo publik: log workflow dan kode tidak boleh memuat nominal, nama customer, nama HP,
  atau teks notifikasi. Diagnosa hanya boleh menampilkan status dan jam.
- Jangan pernah meminta user ID, PIN, atau kata sandi bank. Fitur ini hanya membaca notifikasi
  yang sudah tampil di HP.
- Jangan menyentuh aplikasi atau container usaha lain di server yang sama tanpa izin pemilik.
- Jangan mengubah fungsi cetak apa pun.
- Daftar aplikasi bank ditulis tetap di kode server, tidak bisa ditambah dari pengaturan.

YANG PERLU DISESUAIKAN UNTUK USAHA INI (tanyakan ke pemilik kalau tidak ada di repo)
- Bank dan aplikasinya (nama paket Android), dan contoh teks notifikasi uang masuk yang asli.
  Tanpa contoh asli, jangan menebak format; minta 1–2 screenshot.
- Metode pembayaran mana yang dianggap transfer (TF, QRIS, dan seterusnya) dan dari mana total
  nota dihitung.
- Peran pengguna yang setara dengan Admin, packing, dan Owner.
- Apakah aplikasi tujuan sudah punya aplikasi Android (WebView) sendiri. Kalau belum, buat brand
  baru dari folder android/ di slm-internal.

URUTAN KERJA
1. Baca patokan dan repo tujuan; tulis daftar perbedaan (skema penjualan, peran, push, DO).
2. Server lebih dulu: model dan migrasi, parse, match, store, API, tes. Jalankan tes.
3. Halaman: HP bank, Uang Masuk Bank (Owner), Pembayaran, Siap Dikirim. Cek di lebar HP 390px
   dan desktop; tidak boleh ada yang bergeser ke samping.
4. Android: listener, pengirim, bridge, brand; build lewat workflow di VPS; cek tanda tangan.
5. Uji dari ujung ke ujung dengan satu transfer kecil sungguhan sebelum menyatakan selesai.

LAPORKAN
Hasil tiap langkah, apa yang sudah diuji dan dengan cara apa, apa yang belum diuji, dan apa yang
harus dilakukan pemilik di HP (pasang APK, izin notifikasi, Autostart).
```

---

## Prompt B — Versi iPhone

**Penting sebelum memakai prompt ini:** iPhone tidak mengizinkan satu aplikasi membaca notifikasi aplikasi lain. Fitur Android di atas tidak bisa ditiru persis di iPhone, dengan cara apa pun yang lolos aturan Apple. Prompt ini meminta jalan yang memang mungkin, dan meminta agen berkata jujur kalau suatu jalan ternyata tidak tersedia.

```text
TUJUAN
Uang masuk ke rekening bank tercatat otomatis di sistem <NAMA APLIKASI>, untuk pemilik yang
memakai iPhone. Patokan hasil dan alurnya adalah fitur "HP Notifikasi Bank" di repo
lrmcorp/slm-internal (baca lib/bankNotifications/*, app/api/bank-notifications/**,
app/pembayaran/page.tsx, dan Prompt A). Bagian server, pencocokan, menu Pembayaran, konfirmasi
Admin, dan Siap Dikirim dipakai apa adanya. Yang berbeda hanya cara data uang masuk sampai ke
server.

FAKTA YANG HARUS DITERIMA
iOS tidak punya padanan NotificationListenerService. Aplikasi iPhone tidak bisa membaca
notifikasi aplikasi bank. Jangan membuat aplikasi iOS yang mengaku bisa, jangan memakai
jailbreak, profil MDM, perekaman layar, atau trik aksesibilitas. Kalau semua jalan di bawah
tidak cocok untuk bank pemilik, katakan begitu dan sarankan jalan 1.

JALAN YANG BOLEH, urut dari yang paling bisa diandalkan
1. HP Android murah khusus sebagai "HP bank" (disarankan). Aplikasi bank yang sama dipasang di
   HP itu dengan akun bank yang sama; iPhone pemilik tetap dipakai seperti biasa. Ini memakai
   fitur yang sudah ada tanpa perubahan. Sebaiknya bukan Xiaomi, karena menu izinnya tersembunyi.
2. Otomasi Pintasan (Shortcuts) di iPhone. Pemicu yang tersedia hanya Pesan (SMS) dan Email,
   bukan notifikasi aplikasi. Jadi ini hanya berlaku kalau bank mengirim SMS atau email untuk
   uang masuk. Otomasi: saat pesan/email dari pengirim bank diterima dan memuat kata uang masuk
   → "Get Contents of URL" (POST JSON) ke endpoint ingest dengan Authorization: Bearer <token>.
   Periksa di dokumentasi Apple versi iOS pemilik apakah pemicu itu bisa "Run Immediately" tanpa
   konfirmasi; kalau tidak bisa, jalan ini tidak otomatis dan harus dikatakan apa adanya.
3. Email bank diteruskan ke server. Kalau bank mengirim email uang masuk, buat aturan terusan
   otomatis di kotak surat ke alamat penerima milik server (inbound email webhook), lalu server
   membaca nominalnya. Tidak bergantung pada HP sama sekali.
4. Jalur resmi bank: API mutasi/rekening koran untuk nasabah bisnis, atau notifikasi pembayaran
   dari penyedia QRIS/payment gateway (webhook). Paling rapi, tapi butuh pendaftaran oleh pemilik.
5. Cadangan manual yang sudah ada: Admin "Upload bukti" di Pembayaran → Belum dibayar, Owner
   menyetujui.

YANG HARUS DIKERJAKAN
1. Tanyakan ke pemilik, dengan pilihan yang jelas: bank apa, apakah bank mengirim SMS atau email
   saat uang masuk (minta satu contoh, nominal boleh ditutup), dan apakah bersedia memakai HP
   Android khusus. Jangan membangun apa pun sebelum ini terjawab.
2. Kalau jalan 1: tidak ada kode baru. Tulis panduan pasang langkah demi langkah.
3. Kalau jalan 2 atau 3: tambah satu endpoint penerima di server (mis.
   /api/bank-notifications/ingest-text) yang menerima { source, sender, text, receivedAt },
   memakai token per perangkat yang sama (hash di server, bisa dicabut Owner), lalu memanggil
   parser dan pencocok yang sudah ada. Tambah pola parser untuk format SMS/email bank itu dari
   contoh ASLI, beserta tesnya. Aturan tetap: hanya uang masuk yang jelas; OTP, PIN, kata sandi,
   dan uang keluar tidak pernah disimpan; duplikat dicatat sekali; teks asli dihapus 90 hari.
4. Untuk jalan 2, buat halaman panduan di aplikasi (hanya Owner) yang menampilkan token sekali
   saja dan langkah membuat otomasi Pintasan, tombol demi tombol. Token tidak boleh muncul di
   log, URL, atau repo.
5. Sediakan cara melihat sambungan tanpa data sensitif: jam terakhir perangkat/sumber mengirim
   dan status HTTP terakhir, terlihat oleh Owner.
6. Uji dengan satu pesan/email contoh buatan sendiri, lalu satu transfer kecil sungguhan.

BATASAN KERAS
- Sama dengan Prompt A: tanpa rahasia di chat/log/repo, tanpa PIN atau login bank, log publik
  hanya status dan jam, jangan sentuh aplikasi usaha lain tanpa izin, jangan ubah fungsi cetak.
- Jangan menjanjikan "otomatis penuh" untuk iPhone sebelum terbukti dengan uji sungguhan.

LAPORKAN
Jalan mana yang dipilih dan alasannya, apa yang sudah diuji dengan transfer sungguhan, apa yang
belum, dan batasan yang tersisa (misalnya otomasi Pintasan berhenti kalau iPhone mati atau
pemicunya meminta konfirmasi).
```

---

## Catatan pemakaian

- Ganti bagian dalam kurung sudut `<...>` sebelum menempel.
- Untuk usaha yang aplikasinya satu server dengan SLM (MJ, ANKJY), sebutkan nama aplikasinya di baris TUJUAN dan beri sesi itu akses ke repo tersebut dan ke `lrmcorp/slm-internal`.
- Kedua prompt sengaja meminta contoh teks notifikasi asli. Tanpa itu, pembacaan nominal hanya tebakan.
