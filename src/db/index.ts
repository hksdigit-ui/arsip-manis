import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const useSsl = process.env.SQL_SSL === 'true';
    const connectionString = process.env.DATABASE_URL?.trim();

    global._postgresPool = new Pool(
      connectionString
        ? {
            connectionString,
            ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
            max: 10,
            connectionTimeoutMillis: 15000,
          }
        : {
            host: process.env.SQL_HOST,
            ...(process.env.SQL_PORT ? { port: Number(process.env.SQL_PORT) } : {}),
            user: process.env.SQL_USER,
            password: process.env.SQL_PASSWORD,
            database: process.env.SQL_DB_NAME,
            ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
            max: 10,
            connectionTimeoutMillis: 15000,
          }
    );

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
