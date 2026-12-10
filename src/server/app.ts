import express from 'express';
import helmet from 'helmet';
import adminRoutes from './routes/adminRoutes.ts';
import archiveRoutes from './routes/archiveRoutes.ts';
import authRoutes from './routes/authRoutes.ts';
import dashboardRoutes from './routes/dashboardRoutes.ts';
import loanRoutes from './routes/loanRoutes.ts';
import reportRoutes from './routes/reportRoutes.ts';
import userRoutes from './routes/userRoutes.ts';
import { describeDbError, pool } from '../db/index.ts';

export function createApp(): express.Express {
  const app = express();

  app.set('trust proxy', 1);

  // Normalize Netlify / serverless function prefixes so Express always sees /api/...
  app.use((req, _res, next) => {
    const fnPrefix = '/.netlify/functions/api';
    if (req.url.startsWith(fnPrefix)) {
      const stripped = req.url.slice(fnPrefix.length) || '/';
      req.url = stripped.startsWith('/api') ? stripped : `/api${stripped.startsWith('/') ? '' : '/'}${stripped}`;
    }
    next();
  });

  // Security headers (allow iframe preview in AI Studio while keeping strict protections)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
    })
  );

  // Strict CORS check (supports same-origin proxies & explicit ALLOWED_ORIGIN list)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const allowed =
      process.env.ALLOWED_ORIGIN?.split(',')
        .map((s) => s.trim())
        .filter(Boolean) || [];

    const protoHeader = req.headers['x-forwarded-proto'];
    const proto =
      typeof protoHeader === 'string' && protoHeader.length > 0
        ? protoHeader.split(',')[0].trim()
        : req.protocol;
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    const host =
      typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : '';
    const hostOrigin = host ? `${proto}://${host}` : '';
    const appOrigin = process.env.APP_URL?.trim().replace(/\/+$/, '') || '';
    const netlifyOrigin = process.env.URL?.trim().replace(/\/+$/, '') || '';
    const deployPrimeOrigin =
      process.env.DEPLOY_PRIME_URL?.trim().replace(/\/+$/, '') || '';

    if (
      origin &&
      (origin === hostOrigin ||
        (appOrigin && origin === appOrigin) ||
        (netlifyOrigin && origin === netlifyOrigin) ||
        (deployPrimeOrigin && origin === deployPrimeOrigin) ||
        allowed.includes(origin))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }

    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Healthcheck (pass ?db=1 to test PostgreSQL connectivity and schema readiness)
  app.get('/api/health', async (req, res) => {
    if (req.query.db !== '1') {
      res.json({ ok: true, service: 'ARSIP-MANIS' });
      return;
    }
    try {
      const result = await pool.query(
        "SELECT 1 AS ok, to_regclass('public.users') AS users_table"
      );
      res.json({
        ok: true,
        service: 'ARSIP-MANIS',
        database: 'connected',
        initialized: Boolean(result.rows[0]?.users_table),
      });
    } catch (err: any) {
      console.error('Healthcheck DB error:', err);
      res.status(500).json({
        ok: false,
        service: 'ARSIP-MANIS',
        database: 'error',
        error: describeDbError(err),
        code: err?.code || null,
      });
    }
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/archives', archiveRoutes);
  app.use('/api/loans', loanRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // Global Express error handler so unexpected failures return structured JSON instead of 502 HTML
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled API error:', err);
      if (res.headersSent) return;
      res.status(err?.status || 500).json({
        error:
          typeof err?.message === 'string' && err.message.length > 0
            ? err.message
            : 'Terjadi kesalahan pada server API.',
      });
    }
  );

  return app;
}
