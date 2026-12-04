# Cara ikut mengembangkan Klepi

Terima kasih sudah mau bantu! 🟢 Semua bentuk kontribusi diterima.

## Lapor bug atau usul fitur

Buka [Issue](../../issues/new) dan tulis:
- versi Klepi (lihat Pengaturan) dan perangkatnya (Windows 10/11 atau Android berapa),
- langkah untuk memunculkan masalahnya, apa yang kamu harapkan, dan apa yang terjadi,
- tangkapan layar kalau ada. **Hapus dulu data pribadi** (nama, tugas, token) dari gambar.

## Kirim perubahan (pull request)

1. Fork repo ini, lalu buat branch baru: `git checkout -b fitur/nama-singkat`.
2. Jalankan aplikasinya (lihat bagian *Build sendiri* di README). Untuk mengubah tampilan saja,
   cukup buka folder `src/` dengan server statis dan buka `index.html` di browser.
3. Buat perubahan sekecil mungkin yang menyelesaikan satu hal.
4. Cek di mode terang **dan** gelap, dan kalau menyentuh UI, juga di lebar layar HP.
5. Commit dengan pesan yang jelas (Bahasa Indonesia atau Inggris boleh), push, lalu buka pull request
   yang menjelaskan *apa* yang berubah dan *kenapa*. Sertakan tangkapan layar untuk perubahan tampilan.

## Gaya kode

- **Tanpa framework dan tanpa dependensi npm.** UI ditulis HTML/CSS/JS murni (ES modules) supaya tetap ringan.
- Hemat RAM itu fitur utama: hindari polling, timer yang sering, dan gambar bitmap besar (pakai SVG).
- Teks di aplikasi memakai Bahasa Indonesia yang santai dan ramah.
- Rust: jalankan `cargo fmt` dan `cargo clippy` di `src-tauri/`. Perintah Tauri yang membuat jendela harus `async`
  (versi sinkron bisa macet di Windows).
- Perubahan di `src-tauri/src/google.rs` atau `github.rs` biasanya perlu dicerminkan di `android/web/js/bridge.js`,
  karena versi Android memakai jembatan JS itu sebagai pengganti backend Rust.
- Kelas CSS `.ev` dipakai grid jadwal (position: absolute), jangan dipakai ulang di tempat lain.

## Keamanan dan rahasia

Jangan pernah meng-commit keystore Android, password, token GitHub, Client secret Google, atau file data
(`klepi-data.json`, `google.json`, `github.json`). `.gitignore` sudah menolak sebagian besar, tapi tetap cek
`git status` sebelum commit. Kalau menemukan celah keamanan, laporkan lewat Issue tanpa detail eksploitnya,
atau hubungi pemilik repo secara pribadi.

## Lisensi

Dengan mengirim kontribusi, kamu setuju kontribusimu dirilis di bawah lisensi yang sama dengan proyek ini ([MIT](LICENSE)).
