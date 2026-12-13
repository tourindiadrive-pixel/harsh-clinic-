// Run the actual Vite client with the opt-in proxy and an ephemeral test session.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import bundled from '@sparticuz/chromium';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const dir = mkdtempSync(join(tmpdir(), 'precure-s2-'));
const token = readFileSync(0, 'utf8');
let browser, server;
try {
  execFileSync('tar', ['xf', '-', '-C', dir], {
    input: brotliDecompressSync(readFileSync('node_modules/@sparticuz/chromium/bin/al2023.tar.br')),
  });
  process.env.TMPDIR = dir;
  browser = await chromium.launch({
    executablePath: await bundled.executablePath(),
    env: { ...process.env, LD_LIBRARY_PATH: join(dir, 'lib') },
    args: ['--disable-gpu'],
  });
  server = await createServer({
    mode: 'test',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    logLevel: 'error',
  });
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status());
  });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  if (process.argv[2] === 'workspace') {
    const { workspace } = await import('./workspace.mjs');
    await workspace(page, origin, JSON.parse(token), errors);
  } else if (process.argv[2] === 'auth') {
    // Intercept authorization in Chromium; Python supplies signed mock token + JWKS.
    await page.route('https://accounts.google.com/o/oauth2/v2/auth?*', async (route) => {
      const state = new URL(route.request().url()).searchParams.get('state');
      assert.ok(state);
      await route.fulfill({
        status: 302,
        headers: {
          location: `${origin}/local-api/api/v1/auth/google/callback?code=synthetic-authorization&state=${encodeURIComponent(state)}`,
        },
      });
    });
    await page.goto(origin + '/patient');
    await page.getByText('Sign in required').waitFor();
    assert.deepEqual(errors.splice(0), [401]);
    await page.getByRole('button', { name: 'Sign in / Portal' }).click();
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    await page.getByText(/Signed in as PATIENT/).waitFor();
    assert.deepEqual(errors.splice(0), [401]);
    const sessionCookie = async () =>
      (await page.context().cookies()).find((c) => c.name === 'precure_session');
    const cookie = await sessionCookie();
    assert.ok(cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Strict');
    assert.ok(!(await page.evaluate(() => document.cookie)).includes('precure_session'));
    const visits = page.waitForResponse(r => r.url().endsWith('/workspace/visits'));
    await page.getByRole('button', { name: 'Open portal' }).click();
    assert.equal((await visits).status(), 200);
    await page.getByText('Session & sign out').first().waitFor({ state: 'attached' });
    assert.equal(await page.locator('#role-preview-select').count(), 0);
    await page.goto(origin + '/admin');
    await page.getByText('Access denied').waitFor();
    await page.goto(origin + '/login');
    const refresh = page.waitForResponse((r) => r.url().endsWith('/auth/session/refresh'));
    await page.getByRole('button', { name: 'Renew session' }).click();
    assert.equal((await refresh).status(), 200);
    assert.ok((await sessionCookie()).value !== cookie.value);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('Sign in to your account').waitFor();
    assert.equal(await sessionCookie(), undefined);
    assert.deepEqual(errors.splice(0), [401]);
  } else if (process.argv[2] === 'cashfree') {
    let sdkLoads = 0;
    const payments = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/v1/payments/')) payments.push(req);
    });
    await page.route('https://sdk.cashfree.com/js/v3/cashfree.js', (route) => {
      sdkLoads++;
      return route.fulfill({
        contentType: 'application/javascript',
        body: `window.Cashfree = config => ({checkout: async options => {
        if (config.mode !== 'sandbox' || !options.paymentSessionId || options.redirectTarget !== '_modal') throw Error();
        return {paymentDetails:{paymentStatus:'SUCCESS'}};
      }})`,
      });
    });
    await page
      .context()
      .addCookies([
        { url: origin, name: 'precure_session', value: token, httpOnly: true, sameSite: 'Strict' },
      ]);
    await page.goto(origin + '/services');
    await page.getByRole('button', { name: 'View times' }).click();
    await page
      .getByRole('button', { name: /1 open/ })
      .first()
      .click();
    await page.getByRole('button', { name: /Revalidate Capacity/ }).click();
    await page.getByText(/Capacity revalidated/).waitFor();
    const submit = page.getByRole('button', { name: 'Submit Verified Server Checkout' });
    await submit.click();
    await page.getByText(/Local reservation pending payment/).waitFor();
    assert.equal(sdkLoads, 0);
    await page.getByRole('button', { name: 'Open Cashfree sandbox' }).click();
    await page.getByText(/Sandbox payment not confirmed/).waitFor();
    assert.equal(sdkLoads, 1);
    const synced = page.waitForResponse((r) => r.url().endsWith('/sync'));
    await page.getByRole('button', { name: 'Check sandbox status' }).click();
    assert.equal((await synced).status(), 200);
    assert.equal(payments.length, 3);
    const session = payments[0].headers()['x-workspace-session'];
    assert.ok(/^[a-f0-9]{24}$/.test(session));
    assert.ok(payments.every((p) => p.headers()['x-workspace-session'] === session));
    assert.ok(payments.every((p) => Boolean(p.headers()['idempotency-key'])));
    assert.deepEqual(Object.keys(payments[0].postDataJSON()), ['paymentReference']);
    assert.ok(payments.slice(1).every((p) => p.url().endsWith(`/${payments[0].postDataJSON().paymentReference}/sync`)));
    assert.deepEqual(payments.slice(1).map((p) => p.postDataJSON()), [{}, {}]);
    const confirmed = process.argv[3] === 'confirmed';
    await page.getByText(confirmed ? /Sandbox payment verified/ : /Sandbox payment not confirmed/).waitFor();
    const pending = await page.evaluate(() => sessionStorage.getItem('precure_pending_booking_intent_v1'));
    if (confirmed) assert.equal(pending, null);
    else assert.equal(JSON.parse(pending).pendingBookingReference, payments[0].postDataJSON().paymentReference);
    assert.ok(await submit.isDisabled());
  } else {
    await page.goto(origin);
    const form = page.locator('form').filter({ hasText: 'Submit Clinic Enquiry' });
    await form.getByPlaceholder('Your full name').fill('Synthetic Browser');
    await form.getByPlaceholder('10-digit Indian mobile').fill('9000000000');
    await form.locator('textarea').fill('Browser inquiry test');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'Submit Clinic Enquiry' }).click();
    await form.getByRole('status').waitFor();
    await form.getByText('Enquiry submitted to clinic desk.').waitFor();
    await page
      .context()
      .addCookies([
        { url: origin, name: 'precure_session', value: token, httpOnly: true, sameSite: 'Strict' },
      ]);
    await page.goto(origin + '/services');
    await page.getByText('Reviewed consultation').waitFor();
    await page.getByText('₹100', { exact: true }).waitFor();
    assert.equal(await page.getByText('Urine Routine & Microscopy').count(), 0);
    await page.getByRole('button', { name: 'Branch B' }).click();
    await page.getByText('No published services for this selection.').waitFor();
    assert.equal(await page.getByText('Reviewed consultation').count(), 0);
    await page.getByRole('button', { name: 'Branch A' }).click();
    await page.getByRole('button', { name: 'View times' }).click();
    await page
      .getByRole('button', { name: /1 open/ })
      .first()
      .click();
    await page.waitForURL(origin + '/checkout');
    await page.getByRole('button', { name: /Revalidate Capacity/ }).click();
    await page.getByText(/Capacity revalidated/).waitFor();
    const submit = page.getByRole('button', { name: 'Submit Verified Server Checkout' });
    await submit.click();
    await page.getByText(/Local reservation pending payment/).waitFor();
    assert.ok(await submit.isDisabled());
    await page.reload();
    assert.ok(await submit.isDisabled());
    await page.getByRole('button', { name: 'Verify / Resume Payment' }).click();
    await page.getByText(/Payment is not settled/).waitFor();
    // A corrupt 200 must not show the preview catalogue or prior branch data.
    await page.route(
      '**/jhotwara-clinic/catalogue',
      (route) => route.fulfill({ json: [{ title: 'Unreviewed' }] }),
      { times: 1 },
    );
    await page.goto(origin + '/services');
    await page.getByText(/couldn’t verify these details/).waitFor();
    assert.equal(await page.locator('article').count(), 0);
    assert.equal(await page.getByText('Urine Routine & Microscopy').count(), 0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('Reviewed consultation').waitFor();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server?.close();
  rmSync(dir, { force: true, recursive: true });
}
