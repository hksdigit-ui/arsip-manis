import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app.ts';
import { initRealtimeServer } from './src/server/realtime.ts';

async function startServer() {
  const app = createApp();
  const PORT = Number(process.env.PORT) || 3000;

  // Frontend Vite middleware (dev) or static dist (prod)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build frontend belum tersedia.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  initRealtimeServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ARSIP MANIS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SIPAR server:', err);
  process.exit(1);
});
