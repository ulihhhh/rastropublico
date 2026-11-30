import path from 'node:path';
import { serve } from '@hono/node-server';
import { config } from 'dotenv';
import { createApp } from './app.js';

config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const port = Number(process.env.API_PORT ?? 3001);
const app = createApp();

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Rastro Público API escuchando en http://localhost:${info.port}`);
});
