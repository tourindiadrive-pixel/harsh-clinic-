import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
export async function workspace(page, origin, fixture, errors) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const show = (text) => page.getByText(text).first().waitFor();
  async function open(user, path) {
    await page
      .context()
      .addCookies([
        { url: origin, name: 'precure_session', value: fixture[user], httpOnly: true, sameSite: 'Strict' },
      ]);
    await page.goto(origin + path);
  }
  page.on('dialog', (d) => d.accept());
  const mobile = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const { visit, scenario } = fixture;
  if (scenario === 'identity15') {
    await page.goto(origin + '/login');
    await page.getByLabel(/Test number/).fill('0001000004');
    assert.deepEqual(errors.splice(0), [401]);
    await button('Request test code').click();
    await page.getByLabel('Display name').fill('Synthetic user');
    await page.getByLabel(/Sandbox code/).fill('246810');
    await button('Verify and register').click();
    await button('Profile & devices').click();
    await page.getByLabel('Account display name').fill('Sandbox rename');
    await button('Save profile').click();
    await show(/Profile saved/);
    await button('Sign out other devices').click();
    await show(/Other sessions revoked/);
    assert.equal(await page.getByLabel('Account display name').inputValue(), 'Sandbox rename');
    await mobile();
  } else if (scenario === 'family15') {
    const care = async (user) => {
      await open(user, '/patient');
      await button('Family access & dependent visits').click();
    };
    await care('guardian');
    await button('Create pairing code').click();
    const invite = (await page.getByText(/Pairing code · /).innerText()).split(' · ')[1];
    await care('patient');
    await page.getByLabel('Guardian’s pairing code').fill(invite);
    await button('Grant guardian access').click();
    await show(/Access granted/);
    await care('guardian');
    await button('Show check-in QR').click();
    await page.getByAltText('Check-in QR').waitFor();
    assert.ok(await page.getByAltText('Check-in QR').evaluate((img) => img.naturalWidth > 0));
    await page.getByText('Scanner text', { exact: true }).click();
    const payload = await page.locator('code').innerText();
    await page.goto(origin + '/services');
    await button('View times').first().click();
    await page
      .getByRole('button', { name: /1 open/ })
      .first()
      .click();
    await page.getByLabel('Booking for').selectOption(fixture.patientId);
    await page.getByRole('button', { name: /Revalidate Capacity/ }).click();
    await show(/Capacity revalidated/);
    await page.reload();
    assert.equal(await page.getByLabel('Booking for').inputValue(), fixture.patientId);
    await button('Submit Verified Server Checkout').click();
    await show(/Local reservation pending payment/);
    await open('staff', '/staff/queue');
    await page.getByLabel('Scan a booking QR').fill(payload);
    await button('Verify & check in').click();
    await show(/Checked in · T-1/);
    await mobile();
    await care('patient');
    await button('Revoke access').click();
    await show('No active links.');
  } else if (scenario === 'report15') {
    await open('guardian', '/patient');
    await button('Family access & dependent visits').click();
    const download = page.waitForEvent('download');
    await button('Request private report').click();
    assert.equal((await download).suggestedFilename(), 'report.pdf');
  } else if (scenario === 'business15') {
    await open('admin', '/admin/campaigns');
    await page.getByLabel('Audience').selectOption('VIP');
    await button('Preview audience').click();
    await button('Queue dry run').click();
    await show(/[1-9]\d* queued · dry run only/);
    await open('admin', '/admin/pos');
    await page.getByLabel('Opening float (paise)').fill('500');
    await button('Open shift').click();
    await show('Shift open.');
    await page
      .locator('article')
      .filter({ hasText: fixture.source.slice(0, 8) })
      .getByRole('button')
      .click();
    const number = (await page.getByText(/Invoice issued:/).innerText()).split(': ')[1];
    await page.getByLabel('Counted cash (paise)').fill('10500');
    await button('Close shift').click();
    await show(/Closed · variance/);
    await button('Invoices & ledger').click();
    await page.locator('article').filter({ hasText: number }).getByText('Invoice', { exact: true }).click();
    for (const kind of ['Invoice', 'Receipt']) {
      const pending = page.waitForEvent('download');
      await button(kind + ' PDF').click();
      assert.equal((await pending).suggestedFilename(), kind.toLowerCase() + '.pdf');
    }
    await page.getByLabel('Adjustment (paise)').fill('100');
    await page.getByLabel('Reason', { exact: true }).fill('Correction');
    await button('Post credit note').click();
    await show(/Cr payable/);
    await page.getByLabel('Employer name').fill('Synthetic contract');
    await page.getByLabel(/Discount \(basis/).fill('1000');
    await page.getByLabel(/Credit limit/).fill('10000');
    await button('Create employer').click();
    const firm = page.getByRole('heading', { name: /Synthetic contract/ }).locator('..');
    await firm.getByLabel('CRM reference').fill(fixture.ref);
    await firm.getByRole('button', { name: 'Link employee' }).click();
    await firm.getByRole('checkbox').check();
    await firm.getByRole('button', { name: 'Issue consolidated invoice' }).click();
    await show(/Corporate invoice · ₹90.01/);
    await mobile();
  } else if (scenario === 'pos') {
    await open('admin', '/admin/pos');
    const settle = page
      .locator('article')
      .filter({ hasText: fixture.source.slice(0, 8) })
      .getByRole('button');
    await settle.waitFor();
    await mobile();
    const route = '**/api/v1/pos/settle';
    await page.route(route, (r) => r.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } }));
    await settle.click();
    await page.getByRole('alert').first().waitFor();
    assert.equal(await page.getByText(/Invoice issued:/).count(), 0);
    assert.ok(errors.length > 0 && errors.every((e) => e === 500));
    errors.length = 0;
    await page.unroute(route);
    await page.reload();
    await settle.click();
    await show(/Invoice issued:/);
    const number = (await page.getByText(/Invoice issued:/).innerText()).split(': ')[1];
    await button('Invoices & ledger').click();
    const item = page
      .locator('article')
      .filter({ hasText: number })
      .filter({ has: button('Ledger') });
    await item.getByText('Invoice', { exact: true }).click();
    await show(/Tax ₹/);
    await item.getByText('Ledger', { exact: true }).click();
    await show(/Balanced ledger/);
    await open('admin', '/admin/reports');
    await show('Balanced');
    await mobile();
  } else if (scenario === 'lab') {
    await open('doctor', '/doctor');
    await page.getByLabel('Clinical note').fill('Synthetic signed encounter');
    await page.getByLabel(/Recommended panel/).fill(fixture.panels.join(','));
    await button('Sign encounter').click();
    await show('Encounter signed locally.');
    await open('patient', '/patient/bookings/' + visit);
    await button('Review lab choice').click();
    await button('Accept internal quote').click();
    await show('Choice recorded.');
    await open('doctor', '/doctor');
    await page.getByLabel(/Collection window/).selectOption(fixture.slot);
    await button('Create diagnostic order').click();
    await show('Diagnostic order created.');
    for (const stage of ['BARCODE_COLLECTED', 'PROCESSING', 'VERIFIED', 'RELEASED']) {
      const verify = ['VERIFIED', 'RELEASED'].includes(stage);
      await open(verify ? 'verifier' : 'collector', '/lab');
      await page.getByLabel('Specimen barcode').fill(fixture.barcode);
      if (verify) await page.getByLabel('Reviewed report SHA-256').fill(fixture.digest);
      await button('Advance to ' + stage).click();
      await show('Sample updated: ' + stage);
    }
    await open('patient', '/patient/reports');
    await button('Check order status').click();
    await show('Current stage: RELEASED');
    await button('Request private report').click();
    await page.getByRole('alert').waitFor();
    assert.deepEqual(errors.splice(0), [503]);
    await mobile();
  } else if (scenario === 'desk') {
    await open('desk', '/staff/bookings');
    await page
      .locator('article')
      .filter({ hasText: visit.slice(0, 8) })
      .getByText('Add to queue')
      .click();
    await show('Visit added to queue.');
    await button('Open desk queue').click();
    const lane = page
      .locator('article')
      .filter({ hasText: fixture.practitioner })
      .filter({ has: button('Check in') })
      .first();
    await lane.getByText('Check in').click();
    await show(/T-1 · CHECKED_IN/);
    for (const [label, state] of [
      ['Call Next', 'CALLED'],
      ['Start visit', 'IN_CONSULT'],
      ['Complete visit', 'COMPLETED'],
    ]) {
      await page
        .locator('article')
        .filter({ hasText: fixture.practitioner })
        .getByText(label, { exact: true })
        .first()
        .click();
      await show(`T-1 · ${state}`);
    }
    await open('patient', '/patient/bookings/' + visit);
    await page.getByLabel('Rating').selectOption('1');
    await page.getByLabel(/Feedback ·/).fill('Synthetic desk review');
    await page.getByLabel(/Allow public review/).check();
    await button('Submit feedback').click();
    await show(/Feedback received/);
    await open('admin', '/admin/crm');
    await page.getByLabel('VIP only').check();
    const download = page.waitForEvent('download');
    await button('Export filtered CSV').click();
    const csv = readFileSync(await (await download).path(), 'utf8');
    assert.match(csv, /C-[a-f0-9]{12}/);
    assert.ok(!csv.includes(visit));
    await page
      .locator('article')
      .filter({ hasText: 'Synthetic desk review' })
      .getByText('Approve review')
      .click();
    await show('Review APPROVED');
    await mobile();
    await page.context().setOffline(true);
    await show(/Offline. Reconnect/);
    assert.equal(await button('Export filtered CSV').count(), 0);
  } else if (scenario === 'move') {
    await open('desk', '/staff/bookings');
    await page
      .locator('article')
      .filter({ hasText: visit.slice(0, 8) })
      .getByText('Practitioner unavailable')
      .click();
    await show(/Decision: PENDING_PATIENT_CHOICE/);
    await open('patient', '/patient/bookings/' + visit);
    await page.getByLabel('Replacement window').selectOption(fixture.slot);
    await button('Reschedule at no charge').click();
    await show(/Decision: FREE_RESCHEDULED/);
    await page.reload();
    await button('Cancel visit').waitFor();
    assert.equal(await button('Request full refund').count(), 0);
  } else if (scenario === 'recovery') {
    await open('patient', '/patient/bookings/' + visit);
    await button('Cancel visit').click();
    await show(/Decision: INITIATED/);
    await page.reload();
    await show(/Refund status: INITIATED/);
    assert.equal(await button('Cancel visit').count(), 0);
  } else if (scenario === 'reminder') {
    await open('patient', '/patient');
    await page.getByLabel('Permission').selectOption('yes');
    await button('Save preference').click();
    await show('OPTED_IN');
    await open('desk', '/staff/bookings');
    await page
      .locator('article')
      .filter({ hasText: visit.slice(0, 8) })
      .getByText('Queue 60 min dry run')
      .click();
    await show('Dry run queued. No message sent.');
  } else if (scenario === 'private') {
    await open('patient', '/patient/reports');
    await button('Check order status').click();
    const file = page.waitForEvent('download');
    await button('Request private report').click();
    const dl = await file;
    assert.equal(dl.suggestedFilename(), 'report.pdf');
    assert.match(readFileSync(await dl.path(), 'utf8'), /^%PDF-1.7/);
    await show('Download requested.');
  } else if (scenario === 'stream') {
    const base = origin + '/local-api/api/v1';
    const send = async (path, data) => {
      const res = await page.request.post(base + path, {
        data,
        headers: { 'idempotency-key': crypto.randomUUID() },
      });
      assert.equal(res.status(), 200);
    };
    let attempts = 0;
    await page.route('**/queue/stream', (route) => (++attempts === 1 ? route.abort() : route.continue()));
    await page.addInitScript(() => {
      window.resyncs = 0;
      window.EventSource = class extends EventSource {
        constructor(...args) {
          super(...args);
          window.stream = this;
          this.addEventListener('resync', () => window.resyncs++);
        }
      };
    });
    await open('desk', '/display/queue');
    await show('Today’s tokens');
    const token = page.locator('article').filter({ hasText: fixture.practitioner });
    await page.waitForFunction(() => window.stream?.readyState === 2);
    await send('/branches/jhotwara-clinic/queue/admit', { appointmentId: visit });
    await page.waitForFunction(() => window.resyncs === 1);
    await token.getByText('WAITING').waitFor({ timeout: 4000 });
    await send(`/appointments/${visit}/check-in`, {
      version: 1,
      fromState: 'WAITING',
      toState: 'CHECKED_IN',
    });
    await token.getByText('CHECKED_IN').waitFor({ timeout: 4000 });
    assert.equal(attempts, 2);
    await button('Exit display').click();
    await show('Today’s queue');
    await page.waitForFunction(() => window.resyncs === 2);
    const lane = page.locator('article').filter({ hasText: fixture.practitioner });
    await lane.getByText('Call Next').waitFor();
    await send(`/staff/queue/${visit}/transition`, {
      version: 2,
      fromState: 'CHECKED_IN',
      toState: 'CALLED',
    });
    await lane.getByText('Start visit').waitFor({ timeout: 4000 });
    assert.ok(attempts >= 3);
    // Simulate a silent proxy stall: no reconnect callback, only the 15s poll.
    await page.evaluate(() => {
      window.stream.close();
    });
    const poll = page.waitForResponse((r) => r.url().endsWith('/workspace/queue'), { timeout: 20000 });
    await send(`/staff/queue/${visit}/transition`, {
      version: 3,
      fromState: 'CALLED',
      toState: 'IN_CONSULT',
    });
    assert.equal((await poll).status(), 200);
    await lane.getByText('Complete visit').waitFor({ timeout: 20000 });
    assert.equal(attempts, 3);
  } else if (scenario === 'disabled') {
    await open('admin', '/admin/pos');
    await show(/integration is disabled/);
    assert.equal(await page.locator('article').count(), 0);
    assert.deepEqual(errors.splice(0), [503]);
    await page.route('**/api/v1/auth/session', (r) => r.fulfill({ status: 503, json: {} }));
    await page.goto(origin + '/admin/crm');
    await show('Session not confirmed');
    assert.equal(await button('Export filtered CSV').count(), 0);
    assert.ok(errors.length > 0 && errors.every((e) => e === 503));
    errors.length = 0;
  } else throw Error('Unknown scenario');
}
