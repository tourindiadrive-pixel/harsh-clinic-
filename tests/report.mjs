import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { inspect } from 'node:util';

// Reporter only: node --test retains control of the exit code, including hook and process failures.
export default async function* report(stream) {
  rmSync('test-results/local-evidence.json', { force: true });
  const notVerified = JSON.parse(readFileSync(new URL('not-verified.json', import.meta.url)));
  const cases = [];
  const environment = [process.version, process.platform, process.arch];
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const sha = git('rev-parse', 'HEAD');
  const dirty = Boolean(git('status', '--porcelain'));
  for await (const { type, data } of stream) {
    if (type === 'test:stdout' && /Chromium|server_version/.test(data.message))
      environment.push(data.message.trim());
    if (!['test:pass', 'test:fail'].includes(type)) continue;
    const status = data.skip || data.todo ? 'SKIPPED' : type === 'test:pass' ? 'PASS' : 'FAIL';
    cases.push({
      file: relative(process.cwd(), data.file),
      expected: data.name,
      actual: status,
      durationMs: data.details.duration_ms,
      error: data.details.error && inspect(data.details.error),
    });
  }
  const count = (status) => cases.filter((c) => c.actual === status).length;
  const blocked = Object.keys(notVerified).length;
  const counts = {
    TOTAL: cases.length + blocked,
    PASS: count('PASS'),
    FAIL: count('FAIL'),
    SKIPPED: count('SKIPPED'),
    'NOT VERIFIED': blocked,
  };
  const results = {
    command: 'npm test',
    timestamp: new Date().toISOString(),
    environment,
    sha,
    dirty,
    counts,
    automated: cases.length,
    cases,
    notVerified,
  };
  writeFileSync('test-results/results.json', JSON.stringify(results, null, 2) + '\n');
  yield `\n${JSON.stringify(counts)} (${cases.length} automated; release evidence incomplete)\n`;
  if (!cases.length || counts.SKIPPED || counts.FAIL) process.exitCode = 1;
}
