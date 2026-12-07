# Klepi 🟢

Planner desktop lucu untuk **jadwal, tugas, target, kebiasaan, dan pengeluaran**, lengkap dengan **widget desktop**.
Maskotnya Klepi, si klepon kecil yang ekspresinya ikut berubah sesuai harimu. Ringan (Tauri, bukan Electron),
semua data tersimpan di perangkatmu sendiri, dan ada versi Android-nya juga.

![Halaman Hari Ini](docs/screenshots/hari-ini.png)

## Download

Ambil versi terbaru di halaman **[Releases](../../releases/latest)**:

| File | Untuk |
|---|---|
| `Klepi-Setup-x.y.z.exe` | Windows 10/11, installer (disarankan) |
| `Klepi-Windows.zip` | Windows, versi portable tanpa instal (ekstrak, jalankan `Klepi.exe`) |
| `Klepi-x.y.z.apk` | Android 7.0 ke atas (izinkan "pasang dari sumber tidak dikenal") |

Windows SmartScreen mungkin memperingatkan karena aplikasinya belum ditandatangani. Klik **Info lainnya → Tetap jalankan**.

## Tangkapan layar

| Mode gelap | Dompet | Rekap |
|---|---|---|
| ![Mode gelap](docs/screenshots/mode-gelap.png) | ![Dompet](docs/screenshots/dompet.png) | ![Rekap](docs/screenshots/rekap.png) |

| Detail tugas | Widget desktop | Android |
|---|---|---|
| ![Detail tugas](docs/screenshots/detail-tugas.png) | ![Widget](docs/screenshots/widget.png) | ![Android](docs/screenshots/android.png) |

## Fitur

| Halaman | Isi |
|---|---|
| Hari Ini | Sapaan Klepi, timeline jadwal hari ini, tugas hari ini, centang kebiasaan, progres target |
| Tugas | Tenggat, prioritas (santai/sedang/penting), label, dikelompokkan: telat, hari ini, besok, 7 hari, nanti |
| Jadwal | Tampilan mingguan, agenda sekali atau berulang tiap minggu, klik kotak kosong untuk menambah |
| Target | Target angka dengan progres (+/-), batas waktu, dan tabel kebiasaan 7 hari dengan streak |
| Rekap | Tugas selesai per hari, sesi fokus, label tersering, peta kebiasaan 16 minggu, streak terpanjang |
| Fokus | Timer pomodoro (durasi bisa diatur) + notifikasi saat selesai |
| Dompet | Catat pengeluaran cepat (`kopi 12rb`), kategori otomatis, anggaran bulanan |
| Pengaturan | Nama panggilan, tema terang/gelap/otomatis, widget, pengingat, autostart, ekspor/impor |

**Widget desktop**: Tugas hari ini, Jadwal berikutnya, Target & kebiasaan. Tanpa bingkai, bisa digeser,
diubah ukurannya, posisinya diingat. Ikon pin = selalu di atas; tanpa pin = menempel di desktop.
Bisa dinyalakan dari Pengaturan atau klik kanan ikon tray.

**Tambah tugas pintar**: ketik bebas, misal `presentasi jumat jam 10 #kuliah !`. Klepi mengerti hari ini, besok, lusa,
nama hari, `12/12`, `3 des`, jam (`14`, `14.30`), `#label`, `!` (penting), dan `tiap hari / tiap senin / hari kerja / tiap bulan`.

**Detail tugas**: jam (dengan pengingat notifikasi), pengulangan, subtugas, catatan. Tugas berulang otomatis muncul lagi
setelah dicentang. Timer Fokus bisa dihubungkan ke tugas tertentu.

**Ringkasan pagi**: notifikasi jam 07.00 berisi jumlah tugas dan agenda hari itu (bisa dimatikan).

**Pintasan keyboard**: `Ctrl+K` atau `/` cari apa saja (Enter pada pencarian kosong = jadikan tugas baru),
`1`–`8` pindah halaman, `N` tambah item baru di halaman itu.

## Kenapa hemat RAM

- **Tauri 2**, bukan Electron. Memakai WebView2 yang sudah ada di Windows 10/11, jadi tidak membawa Chromium sendiri.
  File .exe sekitar 4 MB.
- UI ditulis HTML/CSS/JS murni tanpa framework, tanpa gambar bitmap (maskot & ikon adalah SVG inline).
- Menutup jendela utama **membuang webview-nya dari memori**. Yang tetap hidup hanya ikon tray, widget yang aktif,
  dan thread pengingat kecil di Rust.
- Saat jalan otomatis waktu komputer menyala, hanya widget yang dibuka (jendela utama tidak).
- WebView2 dijalankan dengan fitur latar yang tidak perlu dimatikan dan semua jendela berbagi satu proses renderer.
- Widget hanya menggambar ulang sekali per menit atau saat data berubah. Tidak ada polling lain.

## Data

Semua data disimpan lokal di `%APPDATA%\id.klepi.planner\klepi-data.json` (Windows).
Tidak perlu akun. Internet hanya dipakai kalau kamu menyalakan sinkron Google Calendar/Classroom
atau kartu GitHub; token-nya disimpan lokal (`google.json`, `github.json`) dan tidak pernah dikirim ke tempat lain.
Ekspor membuat salinan di folder Dokumen.

### Sinkron Google Calendar & Classroom (opsional)

Klepi tidak membawa kunci Google bawaan. Setiap pengguna membuat **OAuth Client (Desktop app)** sendiri di
Google Cloud Console, lalu menempel Client ID dan Client secret-nya di **Pengaturan → Google**. Langkah lengkapnya
ditampilkan di aplikasi. Bisa juga memakai tautan iCal tanpa login.

### Sinkron HP ↔ laptop (opsional, sejak 1.5.0)

Kalau akun Google yang sama dihubungkan di aplikasi Windows dan Android, data Klepi (tugas, jadwal, target,
kebiasaan, Dompet, pengaturan) otomatis disamakan lewat folder tersembunyi Klepi di Google Drive
(`appDataFolder`, scope `drive.appdata`: Klepi hanya bisa melihat file miliknya sendiri). Aktifkan
**Google Drive API** di proyek Google Cloud yang sama. Sinkron berjalan saat aplikasi dibuka, beberapa detik
setelah ada perubahan, dan tiap 3 menit. Penggabungan dilakukan per item (yang terakhir diubah menang, item yang
dihapus tidak muncul lagi), jadi mengedit di dua perangkat sekaligus tidak saling menimpa seluruh data.
Agenda Google Calendar/iCal tidak ikut disinkron (tiap perangkat mengambilnya sendiri); untuk tugas Classroom,
hanya catatan, subtugas, prioritas, dan centang milikmu yang dibawa. Logikanya ada di `src/js/store.js`;
pengangkutnya di `src-tauri/src/google.rs` (`cloud_pull`/`cloud_push`) dan `android/web/js/bridge.js`.

## Build sendiri

Prasyarat (Windows): [Rust](https://rustup.rs) dan Microsoft C++ Build Tools (dipasang otomatis oleh rustup-init).

```powershell
cargo install tauri-cli --version "^2" --locked
cd klepi\src-tauri
cargo tauri dev        # jalankan mode pengembangan
cargo tauri build      # buat installer di src-tauri\target\release\bundle\nsis\
```

Hanya ingin melihat tampilannya? Buka folder `src` dengan server statis apa pun
(misal `npx http-server src`) lalu buka `index.html` di browser. Di mode browser data disimpan di localStorage
dan widget tidak tersedia.

## Struktur

```
src/                 UI (HTML/CSS/JS murni)
  index.html         jendela utama
  widget.html        satu file untuk ketiga widget
  js/klepi.js        maskot Klepi (6 ekspresi) sebagai SVG
  js/icons.js        ikon garis buatan sendiri
  js/store.js        penyimpanan + logika data
  css/base.css       palet "jajan pasar" + komponen bersama
src-tauri/
  src/main.rs        simpan data, jendela & widget, tray, pengingat, autostart
  src/google.rs      sinkron Google Calendar & Classroom (OAuth + PKCE)
  src/github.rs      kartu kontribusi GitHub di Rekap
  tauri.conf.json    konfigurasi aplikasi & installer
installer/klepi.nsi  skrip installer NSIS
android/             cangkang WebView Android + jembatan JS (web/js/bridge.js)
docs/screenshots/    gambar untuk README
```

Font: Fredoka & Nunito (SIL Open Font License), dibundel di `src/fonts`.

## Membuat installer (setup.exe)

Installer dibuat dengan NSIS dari `installer/klepi.nsi` (pasang per-pengguna, tanpa admin, shortcut Start Menu,
opsi shortcut Desktop, terdaftar di Settings > Apps, uninstaller yang bisa menyimpan atau menghapus data).
Taruh `Klepi.exe` dan `WebView2Loader.dll` di folder `dist/`, lalu jalankan `makensis installer/klepi.nsi`.

## Build Android

`android/build.sh` membuat APK tanpa Gradle memakai alat SDK dari paket Debian/Ubuntu (lihat komentar di skrip).
APK harus ditandatangani dengan keystore milikmu sendiri:

```bash
export KLEPI_KEYSTORE_PASS='password-keystore-kamu'
export KLEPI_KEYSTORE=/path/ke/klepi.keystore   # kalau belum ada, skrip membuatkannya
bash android/build.sh                           # hasil: android/out/Klepi.apk
```

Keystore **jangan pernah** di-commit. APK yang kamu tanda tangani sendiri tidak bisa dipasang di atas APK resmi
dari Releases (tanda tangannya beda), jadi hapus dulu versi lama saat mencoba build sendiri.

## Ikut mengembangkan

Kontribusi sangat diterima, dari laporan bug, ide fitur, terjemahan, sampai pull request.
Baca [CONTRIBUTING.md](CONTRIBUTING.md) dulu ya.

## Lisensi

Kode Klepi dirilis dengan lisensi [MIT](LICENSE). Font Fredoka & Nunito memakai SIL Open Font License.
