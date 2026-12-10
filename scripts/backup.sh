#!/usr/bin/env bash
set -euo pipefail

# Skrip Backup Terjadwal Database PostgreSQL & Dokumen Berita Acara PDF SIPAR
# Penggunaan: ./scripts/backup.sh
# Disarankan dijalankan via cron setiap hari pukul 02:00:
# 0 2 * * * /path/to/sipar/scripts/backup.sh >> /var/log/sipar_backup.log 2>&1

BACKUP_ROOT="${BACKUP_ROOT:-./backups_external}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-sipar_postgres}"
DB_NAME="${SQL_DB_NAME:-sipar_ciamis}"
DB_USER="${SQL_ADMIN_USER:-sipar_admin}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
TARGET_DIR="${BACKUP_ROOT}/${TIMESTAMP}"

mkdir -p "${TARGET_DIR}"

echo "[$(date -Iseconds)] Memulai backup SIPAR ke ${TARGET_DIR}..."

# 1. Dump database PostgreSQL dalam format custom terkompresi (.dump)
if ! docker exec "${POSTGRES_CONTAINER}" pg_dump -U "${DB_USER}" -d "${DB_NAME}" -F c > "${TARGET_DIR}/sipar_db_${TIMESTAMP}.dump"; then
  echo "[ERROR] pg_dump gagal! Segera periksa container PostgreSQL." >&2
  exit 1
fi

# 2. Backup volume PDF Berita Acara & dokumen pendukung
if docker volume inspect sipar_documents >/dev/null 2>&1; then
  docker run --rm -v sipar_documents:/source:ro -v "$(cd "${TARGET_DIR}" && pwd)":/backup alpine \
    tar -czf "/backup/sipar_documents_${TIMESTAMP}.tar.gz" -C /source .
fi

# 3. Buat checksum integritas SHA256
(cd "${TARGET_DIR}" && sha256sum * > SHA256SUMS.txt)

# 4. Hapus backup lokal yang lebih tua dari RETENTION_DAYS
find "${BACKUP_ROOT}" -maxdepth 1 -type d -mtime +"${RETENTION_DAYS}" -exec rm -rf {} +

echo "[$(date -Iseconds)] Backup selesai: ${TARGET_DIR}"
echo "PENTING: Salin folder ${TARGET_DIR} ke penyimpanan terpisah (NAS / Cloud Storage / Harddisk Eksternal)."
# Contoh sinkronisasi offsite (aktifkan salah satu sesuai infrastruktur):
# rsync -az --delete "${BACKUP_ROOT}/" backupuser@nas-kantor.local:/volume1/backup-sipar/
# rclone sync "${BACKUP_ROOT}" gdrive-kantor:Backup-SIPAR-Ciamis
