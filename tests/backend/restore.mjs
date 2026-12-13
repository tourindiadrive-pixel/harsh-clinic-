// Cold copy only of the synthetic cluster owned by run.mjs. No user paths or URLs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

function fingerprint(root) {
  assert.ok(!existsSync(join(root, 'postmaster.pid')), 'Expected stopped database');
  const digest = createHash('sha256');
  function walk(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      assert.ok(entry.isFile() || entry.isDirectory(), 'Only regular files and directories supported');
      digest.update(JSON.stringify([path, entry.isFile()]));
      if (entry.isDirectory()) walk(path);
      else digest.update(createHash('sha256').update(readFileSync(join(root, path))).digest());
    }
  }
  walk('');
  return digest.digest('hex');
}

// Compare row sets without writing their values to the evidence or test logs.
async function snapshot(cluster) {
  const db = cluster.getPgClient('precure_local', '127.0.0.1');
  await db.connect();
  try {
    const rows = async sql => (await db.query(sql)).rows;
    const [summary] = await rows(`SELECT
      current_setting('server_version') AS postgres,
      (SELECT version_num FROM alembic_version) AS migration,
      (SELECT count(*) FROM legacy_identity_mappings l JOIN patients p ON p.id=l.modern_uuid
         WHERE l.legacy_entity_type='patient')::int AS mappings,
      (SELECT count(*) FROM laboratory_samples s JOIN diagnostic_orders d ON d.id=s.diagnostic_order_id
         WHERE s.stage='RELEASED' AND s.release_revision IS NOT NULL AND s.local_digest IS NOT NULL)::int AS report_refs,
      (SELECT count(*) FROM invoices)::int AS invoices,
      (SELECT sum(total_paise) FROM invoices)::text AS total_paise,
      (SELECT count(*) FROM appointments)::int AS appointments,
      (SELECT count(*) FROM audit_events)::int AS audits`);
    assert.ok(summary.migration && summary.mappings && summary.report_refs && summary.invoices &&
      Number(summary.total_paise) > 0 && summary.appointments && summary.audits, 'Incomplete drill fixtures');
    assert.equal(summary.migration,'s15_business');
    const [checks] = await rows(`SELECT
      (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND convalidated) AS foreign_keys,
      (SELECT count(*)::int FROM pg_policies WHERE schemaname='public') AS policies,
      NOT EXISTS(SELECT FROM pg_constraint WHERE contype='f' AND NOT convalidated) AS validated,
      NOT EXISTS(SELECT FROM pg_trigger WHERE tgenabled='D' AND tgisinternal) AS triggers,
      NOT EXISTS(SELECT FROM legacy_identity_mappings l LEFT JOIN patients p ON p.id=l.modern_uuid
          WHERE l.legacy_entity_type='patient' AND p.id IS NULL) AS mapped`);
    assert.ok(checks.validated && checks.foreign_keys>0 && checks.policies>0 && checks.triggers && checks.mapped);
    const tables = await rows(`SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`);
    const digest = createHash('sha256');
    for (const { tablename } of tables) {
      assert.match(tablename, /^[a-z_][a-z_0-9]*$/);
      const hashes = await rows(`SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS h
                                  FROM public."${tablename}" t ORDER BY 1`);
      digest.update(JSON.stringify([tablename, hashes]));
    }
    await db.query('SET ROLE precure_api');
    const [access] = await rows(`SELECT NOT rolsuper AND NOT rolbypassrls
      AND row_security_active('patients') AND row_security_active('appointments')
      AND row_security_active('accounts') AND row_security_active('memberships')
      AND row_security_active('idempotency_keys') AND NOT EXISTS (SELECT id FROM accounts)
      AND has_schema_privilege(current_user,'clinic_ops','USAGE')
      AND (SELECT bool_and(row_security_active(t) AND NOT has_table_privilege(current_user,t,'SELECT,INSERT,UPDATE,DELETE'))
          FROM unnest(ARRAY['otp_trials','care_links','cash_shifts','credit_postings','marketing_choices','campaign_outbox','employers','sponsorships','company_bills','company_lines']) t)
      AND NOT has_table_privilege(current_user,'legacy_stage','SELECT')
      AND NOT has_table_privilege(current_user,'report_redemptions','SELECT')
      AND row_security_active('diagnostic_orders') AND NOT EXISTS (SELECT id FROM patients)
      AND NOT EXISTS (SELECT id FROM appointments) AS denied FROM pg_roles WHERE rolname=current_user`);
    assert.equal(access.denied, true, 'Restored role must have no patient access without claims');
    return { ...summary, ...checks, tables: tables.length, rowDigest: digest.digest('hex') };
  } finally {
    await db.end();
  }
}

export async function restoreDrill(cluster, options, root) {
  const before = await snapshot(cluster);
  await cluster.stop();
  const start = performance.now();
  const backup = join(root, 'backup');
  const databaseDir = join(root, 'restored');
  const checksum = fingerprint(options.databaseDir);
  cpSync(options.databaseDir, backup, { recursive: true, force: false, errorOnExist: true });
  assert.equal(fingerprint(backup), checksum);
  cpSync(backup, databaseDir, { recursive: true, force: false, errorOnExist: true });
  assert.equal(fingerprint(databaseDir), checksum);
  const restored = new EmbeddedPostgres({ ...options, databaseDir });
  await restored.start();
  try {
    assert.deepEqual(await snapshot(restored), before, 'Synthetic reconciliation mismatch');
  } finally {
    await restored.stop();
  }
  const { rowDigest, ...summary } = before;
  const result = { scope: 'synthetic-cold-copy', status: 'PASS', ...summary,
    elapsedMs: Math.round(performance.now() - start), legacyRestore: 'NOT_VERIFIED' };
  writeFileSync('test-results/restore.json', JSON.stringify(result, null, 2) + '\n');
  console.log(result);
}
