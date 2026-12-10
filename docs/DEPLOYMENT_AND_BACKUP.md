# Panduan Instalasi, Deployment, Migrasi & Backup SIPAR
**Sistem Informasi Peminjaman Arsip Pertanahan — Kantor Pertanahan Kabupaten Ciamis**

---

## 1. Persiapan Environment (`.env`)

1. Salin berkas `.env.example` menjadi `.env`:
   ```bash
   cp .env.example .env
   ```
2. Isi variabel wajib pada `.env` (jangan pernah memasukkan kata sandi asli ke Git/source code):
   - `SQL_DB_NAME`: `sipar_ciamis`
   - `SQL_ADMIN_USER`: `sipar_admin`
   - `SQL_ADMIN_PASSWORD`: Kata sandi kuat untuk PostgreSQL
   - `JWT_SECRET` & `JWT_REFRESH_SECRET`: String acak minimal 64 karakter (`openssl rand -hex 32`)
   - `APP_URL` & `ALLOWED_ORIGIN`: Alamat HTTPS resmi aplikasi (contoh `https://sipar.ciamis.example.id`)

---

## 2. Skenario 1: Deployment pada VPS (Direkomendasikan)

1. Instal Docker Engine dan Docker Compose plugin pada VPS Ubuntu/Debian.
2. Pastikan Firewall (`ufw`) **hanya** membuka port `22` (SSH), `80` (HTTP redirect), dan `443` (HTTPS). **Jangan pernah** membuka port `5432` (PostgreSQL).
3. Siapkan sertifikat SSL/TLS Let's Encrypt ke `./nginx/certs/fullchain.pem` dan `./nginx/certs/privkey.pem`.
4. Jalankan seluruh layanan:
   ```bash
   docker compose up -d --build
   ```
5. Jalankan migrasi skema database Drizzle ke PostgreSQL:
   ```bash
   docker compose exec app npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
6. Buka `https://domain-anda.id` — pada akses pertama kali, sistem menampilkan formulir **Aktivasi Akun Admin Kantor Pertama**. Buat akun Admin utama dengan NIP dan kata sandi yang aman.

---

## 3. Skenario 2: Deployment pada Server Lokal Kantor + WireGuard VPN

Aplikasi yang sama berjalan tanpa mengubah satu baris kode pun:
1. Berikan IP statis LAN pada komputer server kantor (misalnya `192.168.10.50`).
2. Buat sertifikat SSL internal untuk IP/hostname lokal ke `./nginx/certs/`:
   ```bash
   mkdir -p nginx/certs
   openssl req -x509 -nodes -days 825 -newkey rsa:2048 \
     -keyout nginx/certs/privkey.pem \
     -out nginx/certs/fullchain.pem \
     -subj "/CN=192.168.10.50"
   ```
3. Set `APP_URL=https://192.168.10.50` dan `ALLOWED_ORIGIN=https://192.168.10.50` di `.env`, lalu jalankan `docker compose up -d --build` dan migrasi skema di atas.
4. Untuk akses pegawai dari luar kantor secara aman:
   - Pasang **WireGuard VPN** pada router kantor atau server lokal (port UDP `51820`).
   - Pegawai luar kantor mengaktifkan klien WireGuard dan mengakses `https://192.168.10.50` melalui tunnel terenkripsi tanpa membuka port PostgreSQL ke internet.

---

## 4. Backup & Pemulihan Data (Offsite)

1. Beri izin eksekusi skrip backup dan restore:
   ```bash
   chmod +x scripts/backup.sh scripts/restore.sh
   ```
2. Jalankan backup otomatis harian pukul 02.00 via `crontab -e`:
   ```cron
   0 2 * * * /opt/sipar/scripts/backup.sh >> /var/log/sipar_backup.log 2>&1
   ```
3. **Penyimpanan Terpisah (Wajib):** Jangan menyimpan satu-satunya salinan backup di server database utama. Aktifkan baris `rsync` (ke NAS kantor) atau `rclone` (ke penyimpanan awan terenkripsi) di akhir `scripts/backup.sh`, serta unduh backup berkala dari menu **Pengaturan & Backup** Admin Kantor.
4. Untuk memulihkan (restore) data dari folder backup:
   ```bash
   ./scripts/restore.sh ./backups_external/20261203_020000
   ```

---

## 5. Manajemen Data Demo Sebelum Operasional Resmi

1. Masuk sebagai **Admin Kantor** -> **Pengaturan & Backup** -> **Data Demo Pengujian**.
2. Klik **Muat Data Demo Pengujian** untuk mengisi contoh arsip `BT-001` (berelasi dengan `SU-001`), `BT-002` (tanpa SU), `WRK-001`, dan akun uji `petugas_demo` serta `peminjam_demo`.
3. Sebelum kantor menggunakan SIPAR secara resmi, klik **Hapus Seluruh Data Demo** agar data pengujian terhapus bersih dan tidak bercampur dengan arsip pertanahan asli.
