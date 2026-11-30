import path from 'node:path';
import { config } from 'dotenv';
import { pool } from '@rastropublico/db';
import { runArchiveManifestos } from './jobs/archive-manifestos.js';

config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const job = process.argv[2];

async function main() {
  switch (job) {
    case 'archive-manifestos':
      await runArchiveManifestos();
      break;
    default:
      console.log('Uso: npm run worker -- <job>');
      console.log('Jobs disponibles en Fase 0:');
      console.log('  archive-manifestos   Descarga/indexa PDFs de programas 29-N y calcula SHA-256');
      process.exitCode = job ? 1 : 0;
  }
}

main()
  .catch((err) => {
    console.error('Worker falló:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
