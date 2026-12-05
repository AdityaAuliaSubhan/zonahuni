# ZonaHuni — Panduan Setup Supabase

## Prasyarat
- Buat project Supabase milik ZonaHuni.
- Ambil Project URL dan `anon` / publishable key dari Project Settings > API.
- Jangan gunakan atau menyalin `service_role` key ke frontend.

## Urutan setup
1. Buka SQL Editor dan jalankan `schema.sql`.
2. Buka Storage dan pastikan bucket `zonahuni-photos` dan `zonahuni-data` tersedia.
3. Upload enam file JSON dari folder `data/` ke root bucket `zonahuni-data` dengan nama asli:
   - `Titik_Fasilitas.json`
   - `Jaringan_Jalan.json`
   - `Skoring_Kelayakan_Lingkungan.json`
   - `Buffer_Drainase.json`
   - `Buffer_TongSampah.json`
   - `Zona_Prioritas_Fasilitas.json`
4. Buat akun admin melalui Authentication > Users. Matikan public sign-up bila pengaturannya tersedia untuk project tersebut.
5. Salin UUID user yang dibuat dan jalankan INSERT contoh pada akhir `schema.sql` untuk membuat `admin_profiles` aktif.
6. Isi `SUPABASE_URL` dan `SUPABASE_ANON_KEY` pada `assets/js/supabase-config.js` menggunakan Project URL dan anon/publishable key.
7. Verifikasi login di `/admin.html`.
8. **Kondisi source paket v35:** `USE_SUPABASE_GEOJSON` saat ini sudah bernilai `true`. Karena itu, halaman publik langsung mencoba membaca keenam file dari Storage. Sebelum deployment, pastikan keenam objek dengan nama persis di atas sudah tersedia dan URL publiknya berhasil dibaca. Jika Storage belum siap, developer harus menonaktifkan flag tersebut secara sengaja untuk memakai `data/` lokal. Loader saat ini tidak memiliki fallback otomatis jika satu atau lebih file remote gagal.

## Catatan kebijakan
- `zonahuni-photos` dan `zonahuni-data` publik untuk pembacaan sesuai persetujuan pemilik proyek.
- Mutasi foto dibatasi RLS dan Storage Policy kepada admin aktif.
- Tidak ada kebijakan frontend untuk mengunggah/mengubah file pada `zonahuni-data`. Pembaruan GeoJSON hanya developer melalui proses terpisah.
- Admin tidak dapat menambah, mengedit, atau menghapus geometri spasial.
- Satu metadata foto aktif per pasangan `(object_type, object_id)`.
- `object_type` foto hanya `facility` dan `road`. Polygon digunakan untuk filter galeri, bukan objek foto.
- Foto lama dihapus setelah metadata berhasil diperbarui. Jika penghapusan Storage gagal, developer membersihkan file yatim secara manual.
- Penghapusan foto menghapus metadata lebih dahulu agar trigger riwayat mencatat peristiwa. Jika Storage gagal dihapus, developer membersihkan file secara manual.

## Batas keamanan dan operasional
- Schema ini perlu diuji pada project Supabase target sebelum produksi.
- Admin profile dibuat manual oleh pemilik project. Tidak ada UI pendaftaran/invitasi admin.
- Trigger `log_photo_activity` menulis log dari perubahan tabel `photos`.
- Audit log tidak menyediakan policy UPDATE/DELETE untuk role authenticated.
- Tidak ada Service Role Key pada source frontend.
