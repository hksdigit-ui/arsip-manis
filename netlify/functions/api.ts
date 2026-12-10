import serverless from 'serverless-http';
import { createApp } from '../../src/server/app.ts';

const app = createApp();

export const handler = serverless(app, {
  binary: [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream',
    'image/*',
  ],
});
