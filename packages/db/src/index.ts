import path from 'node:path';
import { config } from 'dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const connectionString =
  process.env.DATABASE_URL ?? 'postgresql://samu@localhost:5432/rastropublico';

export const pool = new Pool({
  connectionString,
  max: 10,
});

export const db = drizzle(pool, { schema });
export * from './schema.js';
export * from './relevance.js';
export * from './governance.js';
