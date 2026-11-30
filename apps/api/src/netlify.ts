import { createApp } from './app.js';

// Adaptador compatible con Netlify Functions v2 (Web Standard Request/Response)
const app = createApp();

export default async function handler(request: Request): Promise<Response> {
  return app.fetch(request);
}

export const config = {
  path: '/api/*',
};
