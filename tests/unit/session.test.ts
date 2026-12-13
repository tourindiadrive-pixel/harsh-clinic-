import { test } from 'node:test';
import assert from 'node:assert/strict';
import { googleRedirect, sessionSchema } from '../../src/core/session';

test('session claims must include a known role, branch and timezone-aware expiry', () => {
  const membership = { role: 'PATIENT', public_slug: 'jhotwara-clinic' };
  const payload = { memberships: [membership], expiresAt: '2030-01-01T00:00:00Z' };
  assert.deepEqual(sessionSchema.parse(payload), payload);
  for (const invalid of [[], [{ ...membership, role: 'ROOT' }], [{ ...membership, public_slug: 'ALL' }]]) {
    assert.equal(sessionSchema.safeParse({ ...payload, memberships: invalid }).success, false);
  }
  assert.equal(sessionSchema.safeParse({ ...payload, expiresAt: '2030-01-01' }).success, false);
});

test('OAuth navigation accepts only the Google authorization endpoint', () => {
  const target = 'https://accounts.google.com/o/oauth2/v2/auth?scope=openid';
  assert.equal(googleRedirect({ authorizationUrl: target }), target);
  for (const url of [
    target.replace('https:', 'http:'),
    target.replace('.com/', '.com.invalid/'),
    target.replace('auth?', 'other?'),
    'javascript:alert(1)',
    '/admin',
  ]) {
    assert.equal(googleRedirect({ authorizationUrl: url }), null);
  }
});
