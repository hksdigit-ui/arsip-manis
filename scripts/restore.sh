#!/usr/bin/env bash
set -euo pipefail

# Skrip Restore Database PostgreSQL & Dokumen Berita Acara SIPAR
# Penggunaan: ./scripts/restore.sh <path_ke_folder_backup>
# Contoh:     ./scripts/restore.sh ./backups_external/20261203_020000

if [ "$#" -lt 1 ]; then
  echo "Penggunaan: $0 <folder_backup>"
  exit 1
fi

SOURCE_DIR="$1"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-sipar_postgres}"
DB_NAME="${SQL_DB_NAME:-sipar_ciamis}"
DB_USER="${SQL_ADMIN_USER:-sipar_admin}"

DUMP_FILE=$(find "${SOURCE_DIR}" -maxdepth 1 -name "sipar_db_*.dump" | head -n 1)
DOCS_TAR=$(find "${SOURCE_DIR}" -maxdepth 1 -name "sipar_documents_*.tar.gz" | head -n 1 || true)

if [ -z "${DUMP_FILE}" ] || [ ! -f "${DUMP_FILE}" ]; then
  echo "[ERROR] File .dump PostgreSQL tidak ditemukan di ${SOURCE_DIR}" >&2
  exit 1
fi

echo "Verifikasi checksum jika tersedia..."
if [ -f "${SOURCE_DIR}/SHA256SUMS.txt" ]; then
  (cd "${SOURCE_DIR}" && sha256sum -c SHA256SUMS.txt)
fi

echo "Menghentikan sementara container aplikasi agar tidak ada koneksi aktif..."
docker compose stop app || true

echo "Merestore database PostgreSQL dari ${DUMP_FILE}..."
cat "${DUMP_FILE}" | docker exec -i "${POSTGRES_CONTAINER}" pg_restore -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists --no-owner

if [ -n "${DOCS_TAR}" ] && [ -f "${DOCS_TAR}" ]; then
  echo "Merestore dokumen PDF Berita Acara dari ${DOCS_TAR}..."
  docker run --rm -v sipar_documents:/target -v "$(cd "${SOURCE_DIR}" && pwd)":/backup alpine \
    sh -c "rm -rf /target/* && tar -xzf /backup/$(basename "${DOCS_TAR}") -C /target"
fi

echo "Menjalankan kembali container aplikasi..."
docker compose start app

echo "[OK] Proses restore SIPAR selesai."
