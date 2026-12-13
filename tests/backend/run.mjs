// Never use a configured database. Isolate the entire backend run, including seeds.
import { restoreDrill } from './restore.mjs';
import EmbeddedPostgres from 'embedded-postgres';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.umask(0o077);
// An interrupted startup/restore must not inherit pytest's successful exit code.
process.exitCode = 1;
mkdirSync('test-results', { recursive: true });
for (const name of ['backend.xml', 'restore.json', 'load.json', 'local-evidence.json']) {
  rmSync(join('test-results', name), { force: true });
}
const socket = createServer();
await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
const { port } = socket.address();
await new Promise((resolve) => socket.close(resolve));
const password = randomUUID();
const drill = process.argv.includes('--restore');
const root = mkdtempSync(join(tmpdir(), 'precure-api-'));
const options = {
  port,
  password,
  user: 'postgres',
  databaseDir: join(root, 'source'),
  persistent: true,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'log_statement=none', '-c', 'log_min_error_statement=panic'],
  onLog: () => {},
};
const cluster = new EmbeddedPostgres(options);
let started = false;
try {
  await cluster.initialise();
  await cluster.start();
  started = true;
  const result = spawnSync(
    '.venv/bin/python',
    ['-m', 'pytest', '-q', '--tb=short', 'tests/backend', '--junitxml=test-results/backend.xml'],
    {
      stdio: 'inherit',
      timeout: 420000,
      env: { ...process.env, TEST_PG_PORT: String(port), TEST_PG_PASSWORD: password },
    },
  );
  if (result.error) throw result.error;
  if (result.status === 0) {
    if (drill) await restoreDrill(cluster, options, root);
    process.exitCode = 0;
  }
} finally {
  if (started) await cluster.stop();
  rmSync(root, { recursive: true, force: true });
}
