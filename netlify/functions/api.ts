import serverless from 'serverless-http';
import { createApp } from '../../src/server/app.ts';

let cachedHandler: ReturnType<typeof serverless> | null = null;

function getHandler() {
  if (!cachedHandler) {
    const app = createApp();
    cachedHandler = serverless(app, {
      binary: [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/octet-stream',
        'image/*',
      ],
    });
  }
  return cachedHandler;
}

export const handler = async (event: any, context: any) => {
  try {
    const fn = getHandler();
    return await fn(event, context);
  } catch (err: any) {
    console.error('Netlify API function error:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: 'Serverless function mengalami kegagalan inisialisasi.',
        detail: err?.message || 'Unknown error',
      }),
    };
  }
};
