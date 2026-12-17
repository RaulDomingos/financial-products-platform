// Starts a persistent local PostgreSQL 18 cluster without Docker.
// Data lives in packages/database/.tmp/pgdata (git-ignored). Stop with Ctrl+C.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const databaseDir = resolve(import.meta.dirname, '..', '.tmp', 'pgdata');
const firstRun = !existsSync(databaseDir);

const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'fpp',
  password: 'fpp',
  port: 5433,
  persistent: true,
  onLog: () => {},
});

if (firstRun) await pg.initialise();
await pg.start();
if (firstRun) await pg.createDatabase('fpp');

console.warn('PostgreSQL 18 ready on postgresql://fpp:fpp@localhost:5433/fpp (Ctrl+C to stop)');

const shutdown = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
