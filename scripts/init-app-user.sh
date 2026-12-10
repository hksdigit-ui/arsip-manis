#!/usr/bin/env bash
set -e
# Skrip inisialisasi tambahan untuk PostgreSQL Docker container
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
EOSQL
