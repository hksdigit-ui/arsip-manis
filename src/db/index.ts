import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function buildConnectionOptions() {
  const rawUrl = process.env.DATABASE_URL?.trim();
  const explicitSsl = process.env.SQL_SSL?.trim().toLowerCase();

  if (rawUrl) {
    // Strip ?sslmode=... so pg doesn't override rejectUnauthorized: false on cloud poolers (Supabase/Neon)
    let cleanUrl = rawUrl;
    let urlHadSsl = false;
    try {
      const parsed = new URL(rawUrl);
      const sslMode = parsed.searchParams.get('sslmode');
      if (sslMode && sslMode !== 'disable') {
        urlHadSsl = true;
      }
      if (parsed.searchParams.has('sslmode')) {
        parsed.searchParams.delete('sslmode');
        cleanUrl = parsed.toString();
      }
    } catch {
      // keep rawUrl if not a standard URL
    }

    const isCloudHosted =
      rawUrl.includes('supabase') ||
      rawUrl.includes('neon.tech') ||
      rawUrl.includes('render.com') ||
      rawUrl.includes('railway') ||
      urlHadSsl;
    const useSsl = explicitSsl === 'true' || (explicitSsl !== 'false' && isCloudHosted);

    return {
      connectionString: cleanUrl,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
      max: 5,
      connectionTimeoutMillis: 4500,
    };
  }

  const useSsl = explicitSsl === 'true';
  return {
    host: process.env.SQL_HOST,
    ...(process.env.SQL_PORT ? { port: Number(process.env.SQL_PORT) } : {}),
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    max: 5,
    connectionTimeoutMillis: 4500,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(buildConnectionOptions());

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export function describeDbError(err: unknown): string {
  const anyErr = err as { code?: string; message?: string } | undefined;
  const code = anyErr?.code || '';
  const msg = anyErr?.message || '';

  if (!process.env.DATABASE_URL?.trim() && !process.env.SQL_HOST?.trim()) {
    return 'Konfigurasi database belum diisi di Environment Variables (DATABASE_URL atau SQL_HOST).';
  }
  if (code === 'ENETUNREACH' || code === 'ETIMEDOUT' || msg.toLowerCase().includes('timeout')) {
    return 'Koneksi ke database timeout atau jaringan tidak terjangkau. Jika memakai Supabase di Netlify, gunakan URL Session/Transaction Pooler (IPv4), bukan Direct Connection (IPv6).';
  }
  if (code === '28P01' || code === '28000') {
    return 'Autentikasi ke database gagal (username atau password database pada DATABASE_URL salah).';
  }
  if (code === '3D000') {
    return 'Nama database tidak ditemukan pada server PostgreSQL.';
  }
  if (code === '42P01') {
    return 'Tabel database belum tersedia.';
  }
  if (msg.toLowerCase().includes('certificate') || msg.toLowerCase().includes('ssl')) {
    return 'Koneksi SSL ke database gagal. Pastikan SQL_SSL=true pada Environment Variables.';
  }
  return 'Gagal terhubung ke database PostgreSQL.';
}

export const pool = createPool();
export const db = drizzle(pool, { schema });
