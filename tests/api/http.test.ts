import assert from 'node:assert/strict';
import { test, before, after, beforeEach } from 'node:test';
import { createServer } from 'node:http';
import { apiClient } from '../../src/api/apiClient';
import { CLIENT_RUNTIME_CONFIG } from '../../src/core/config';
import { DEFAULT_PROVIDER_HTTP_POLICY, type CreateAppointmentCommand } from '../../src/modules/apiContracts';
import { BranchId, PaymentAllocationMode, UserRole } from '../../src/types/domain';

// Real fetch against a loopback-only fault fixture. Never resolve a provider URL.
const requests: { path?: string; body: string; key?: string | string[]; correlation?: string | string[] }[] =
  [];
const responses: number[] = [];
const server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  requests.push({
    path: req.url,
    body,
    key: req.headers['idempotency-key'],
    correlation: req.headers['x-correlation-id'],
  });
  const status = responses.shift() ?? 500;
  if (status === 0) return; // intentionally hang until AbortController cancels the request
  if (status === 503) return res.writeHead(503).end(JSON.stringify({code:"FEATURE_DISABLED_FAIL_CLOSED"}));
  if (status === 201) return res.writeHead(201).end('not JSON');
  if (status === 202) return res.writeHead(202).end(JSON.stringify({ ok: false }));
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(status === 200 ? { receipt: 'synthetic' } : { message: 'private upstream detail' }));
});
const original = { ...CLIENT_RUNTIME_CONFIG };
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  Object.assign(CLIENT_RUNTIME_CONFIG, {
    backendConfigured: true,
    fastApiBaseUrl: `http://127.0.0.1:${address.port}`,
  });
});
beforeEach(() => {
  requests.length = 0;
  responses.length = 0;
});
after(() => {
  Object.assign(CLIENT_RUNTIME_CONFIG, original);
  server.closeAllConnections();
  server.close();
});
const booking: CreateAppointmentCommand = {
  context: {
    orgId: 'org-precure-healthcare',
    branchId: BranchId.JHOTWARA,
    channel: 'PUBLIC_WEB',
    actorRole: UserRole.PATIENT,
    idempotencyKey: 'test-book-0001',
  },
  patientId: 'SYN-1',
  practitionerId: 'SYN-2',
  slotStartIso: '2027-01-01T04:00:00.000Z',
  durationMinutes: 30,
  paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
  rebookingAfter30DaysConsent: true,
};

test('appointment double click sends one HTTP POST with the exact body and retry key', async () => {
  responses.push(200);
  const [first, duplicate] = await Promise.all([
    apiClient.submitAppointment(booking),
    apiClient.submitAppointment(booking),
  ]);
  assert.ok(first.ok);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error.httpStatus, 409);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, `/api/v1/branches/${BranchId.JHOTWARA}/appointments`);
  assert.equal(requests[0].correlation, first.correlationId);
  assert.equal(requests[0].key, booking.context.idempotencyKey);
  assert.deepEqual(JSON.parse(requests[0].body), booking);
});

test('capacity conflict and 429 fail closed without retry storms or upstream data leaks', async () => {
  responses.push(409, 429);
  for (const status of [409, 429]) {
    const result = await apiClient.submitAppointment(booking);
    assert.equal(result.ok, false);
    assert.equal(result.error.httpStatus, status);
    assert.doesNotMatch(JSON.stringify(result), /private upstream/);
  }
  assert.equal(requests.length, 2);
});

test('T15 two 500 responses then success preserve one idempotency and correlation key', async () => {
  responses.push(500, 500, 200);
  const result = await apiClient.submitAppointment(booking);
  assert.ok(result.ok);
  assert.deepEqual(result.data, { receipt: 'synthetic' });
  assert.equal(requests.length, 3);
  assert.ok(
    requests.every((r) => r.correlation === result.correlationId && r.key === booking.context.idempotencyKey),
  );
});

test('T15 unkeyed POST is never retried on timeout or HTTP 500', { timeout: 3000 }, async () => {
  const originalPolicy = { ...DEFAULT_PROVIDER_HTTP_POLICY };
  Object.assign(DEFAULT_PROVIDER_HTTP_POLICY, { connectTimeoutMs: 100, readTimeoutMs: 150 });
  try {
    responses.push(0, 500);
    for (const status of [504, 500]) {
      const result = await apiClient.requestWithTimeout('/synthetic/payment', { method: 'POST' });
      assert.equal(result.ok, false);
      assert.equal(result.error.httpStatus, status);
    }
    assert.equal(requests.length, 2);
  } finally {
    Object.assign(DEFAULT_PROVIDER_HTTP_POLICY, originalPolicy);
  }
});

test('HTTP authentication failures do not loop or expose the request path', async () => {
  responses.push(401, 403);
  for (const status of [401, 403]) {
    const result = await apiClient.requestWithTimeout('/synthetic/private-reference');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'UNAUTHORIZED');
    assert.equal(result.error.httpStatus, status);
    assert.doesNotMatch(JSON.stringify(result), /private-reference/);
  }
  assert.equal(requests.length, 2);
});

test('malformed or explicitly rejected 2xx cannot confirm a booking or cause automatic replay', async () => {
  responses.push(201, 202);
  for (let i = 0; i < 2; i++) {
    const result = await apiClient.submitAppointment(booking);
    assert.equal(result.ok, false);
    assert.equal(result.error.retryable, false);
    assert.match(result.error.safeMessage, /Reconcile/);
  }
  assert.equal(requests.length, 2);
});

test('explicit disabled integration responses stop retries and do not claim acceptance', async () => {
  responses.push(503);
  const res = await apiClient.requestWithTimeout('/api/v1/notifications/send', {
    method: 'POST', idempotencyKey: 'mock-disabled',
  });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'FEATURE_DISABLED_FAIL_CLOSED');
  assert.equal(res.error.retryable, false);
  assert.equal(requests.length, 1);
});
