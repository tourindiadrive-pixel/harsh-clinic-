import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { brotliDecompressSync } from 'node:zlib';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bundled from '@sparticuz/chromium';
import { chromium, type Browser, type Page } from 'playwright-core';
import { preview, type PreviewServer } from 'vite';
import { SCREEN_REGISTRY } from '../../src/modules/screenRegistry';

let browser: Browser;
let server: PreviewServer;
let origin: string;
const dir = mkdtempSync(join(tmpdir(), 'precure-browser-'));
before(async () => {
  // Use packaged shared libraries on minimal Linux runners without system NSS.
  const libs = readFileSync('node_modules/@sparticuz/chromium/bin/al2023.tar.br');
  execFileSync('tar', ['xf', '-', '-C', dir], { input: brotliDecompressSync(libs) });
  // Avoid reusing a binary from a prior run in the shared temporary directory.
  process.env.TMPDIR = dir;
  browser = await chromium.launch({
    executablePath: await bundled.executablePath(),
    env: { ...process.env, LD_LIBRARY_PATH: join(dir, 'lib') },
    args: ['--disable-gpu'],
  });
  console.log('Chromium', browser.version());
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  origin = new URL(server.resolvedUrls!.local[0]).origin;
});
after(async () => {
  await server?.close();
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
});

function scenario(name: string, width: number, exercise: (page: Page) => Promise<void>) {
  test(name, { timeout: 600000 }, async (t) => {
    const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
    t.after(() => context.close());
    context.setDefaultTimeout(15000);
    const errors: string[] = [];
    context.on('weberror', (err) => errors.push(err.error().name));
    context.on('console', (msg) => {
      if (msg.type() === 'error') errors.push('console error on ' + new URL(msg.page()?.url() ?? origin).pathname);
    });
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    try {
      await exercise(await context.newPage());
      assert.deepEqual(errors, []);
    } catch (err) {
      // A crashed renderer must not hide the original assertion or timeout.
      await context.pages().at(-1)?.screenshot({
        path: `test-results/${name.replace(/\W/g, '-')}.png`, fullPage: true,
      }).catch(() => console.warn('Failure screenshot unavailable'));
      throw err;
    }
  });
}

// Full document loads for all routes in the cold sweep; the other widths
// share only cached modules, never a mounted tree or previous role selection.
async function remount(page: Page, path: string) {
  await page.evaluate((path) => {
    sessionStorage.clear();
    history.replaceState(null, '', path);
    window.dispatchEvent(new Event('precure:test-remount'));
    window.scrollTo(0, 0);
  }, path);
  assert.equal(new URL(page.url()).pathname, path);
}

for (const width of [320, 375, 390, 768, 1024, 1440]) {
  scenario(`T17 all registered routes at ${width}px and keyboard registration`, width, async (page) => {
    const failures: { path: string; clipped: string[] }[] = [];
    for (const { routePattern } of SCREEN_REGISTRY) {
      const path = routePattern.replace(':id', 'APT-SYN-1001');
      if (width === 320 || page.url() === 'about:blank') await page.goto(origin + path);
      else await remount(page, path);
      // Detect the lazy mount on its first frame, before Playwright's increasing
      // retry delay. Keep the visibility and route-specific assertions below.
      await page.waitForFunction(() => document.querySelector('#root > *') !== null);
      await page.locator('#root > *').first().waitFor();
      const previewRole = page.getByRole('button', { name: /^Preview as / });
      if (await previewRole.count()) await previewRole.first().click();
      await page.locator('h1,h2').first().waitFor();
      assert.equal(await page.getByText('Workspace Recovery Boundary').count(), 0, path);
      assert.equal(await page.locator('#permission-gate-heading').count(), 0, path);
      const clipped = await page.evaluate(() => {
        const issues = [];
        if (document.documentElement.scrollWidth > innerWidth) issues.push('document overflow');
        for (const el of document.querySelectorAll('input,select,textarea,button,a,h1,h2,h3')) {
          const rect = el.getBoundingClientRect();
          if (!rect.width || (rect.left >= -1 && rect.right <= innerWidth + 1)) continue;
          let parent = el.parentElement;
          while (parent && !['auto', 'scroll'].includes(getComputedStyle(parent).overflowX))
            parent = parent.parentElement;
          if (!parent || parent.getBoundingClientRect().right > innerWidth + 1) {
            issues.push(`${el.tagName} ${el.textContent?.trim().slice(0, 28)}: ${Math.round(rect.right)}`);
          }
        }
        return issues;
      });
      if (clipped.length) failures.push({ path, clipped });
    }
    await page.goto(origin + '/login');
    const open = page.getByRole('button', { name: /First-Time Patient/ });
    await open.focus();
    await page.keyboard.press('Enter');
    const name = page.getByPlaceholder('Patient full name');
    await name.fill('Synthetic Test');
    await page.keyboard.press('Tab');
    const mobile = page.getByPlaceholder('10-digit Indian mobile');
    assert.ok(
      await mobile.evaluate(
        (el) =>
          el === document.activeElement &&
          el.matches(':focus-visible') &&
          parseFloat(getComputedStyle(el).outlineWidth) >= 2,
      ),
    );
    const box = await mobile.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width);
    await page.keyboard.type('9999999999');
    await page.keyboard.press('Enter');
    await page
      .getByText(/account persistence failed closed/)
      .first()
      .waitFor();
    assert.deepEqual(failures, []);
  });
}

scenario('T19 clinic inquiry validates consent and reports unconfigured persistence', 375, async (page) => {
  await page.goto(origin);
  const form = page.locator('form').filter({ hasText: 'Submit Clinic Enquiry' });
  const send = form.getByRole('button', { name: 'Submit Clinic Enquiry' });
  await send.click();
  await form
    .getByRole('alert')
    .getByText(/full name/)
    .waitFor();
  await form.getByPlaceholder('Your full name').fill('Synthetic Test');
  await form.getByPlaceholder('10-digit Indian mobile').fill('9999999999');
  await form.locator('textarea').fill('Synthetic appointment inquiry');
  await send.click();
  assert.match(await form.getByRole('alert').innerText(), /consent/i);
  await form.getByRole('checkbox').check();
  await send.click();
  assert.match(await form.getByRole('status').innerText(), /BACKEND_NOT_CONFIGURED/);
  assert.equal(await page.getByText('Enquiry submitted to clinic desk.').count(), 0);
});

scenario(
  'mobile navigation saves booking through failed Google authentication and checkout',
  320,
  async (page) => {
    await page.goto(origin);
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page
      .getByRole('navigation', { name: 'Mobile navigation' })
      .getByRole('button', { name: 'Book', exact: true })
      .click();
    await page.waitForURL(origin + '/book');
    await page.getByRole('button', { name: /Save Intent/ }).click();
    await page.waitForURL(origin + '/login');
    await page.getByRole('button', { name: /Continue with Google/ }).click();
    await page.getByRole('alert').filter({ hasText: 'BACKEND_NOT_CONFIGURED' }).waitFor();
    await page.getByRole('button', { name: /Restore Booking \(/ }).click();
    await page.waitForURL(origin + '/checkout');
    await page.getByRole('button', { name: 'Submit Verified Server Checkout' }).click();
    await page.getByRole('alert').filter({ hasText: 'BACKEND_NOT_CONFIGURED' }).waitFor();
    assert.equal(await page.getByText(/Confirmed by server/).count(), 0);
  },
);

scenario(
  'patient preview cannot see clinical tools; doctor preview restores the workspace',
  1440,
  async (page) => {
    await page.goto(origin + '/doctor');
    const roles = page.locator('#role-preview-select');
    await roles.selectOption('PATIENT');
    await page.getByRole('heading', { name: /Permission Required for Doctor/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Create Single Lab Order/ }).count(), 0);
    await roles.selectOption('DOCTOR');
    await page.getByRole('button', { name: 'External Referral (No Internal Order)' }).waitFor();
    assert.ok(
      (await page
        .getByText('Clinician / Dietitian Plan Signed')
        .locator('..')
        .locator('input')
        .isChecked()) === false,
    );
    await page.getByRole('button', { name: 'Accept Internal Lab' }).click();
    await page.getByRole('button', { name: /Create Single Lab Order/ }).waitFor();
    assert.ok(await page.getByRole('button', { name: /Create Single Lab Order/ }).isDisabled());
    await page.getByRole('button', { name: 'Medical Doctor', exact: true }).click();
    assert.ok(await page.getByRole('button', { name: 'External Referral (No Internal Order)' }).isDisabled());
  },
);

scenario(
  'T12 CRM download contains filtered masked clients rather than payment or clinical records',
  1440,
  async (page) => {
    await page.goto(origin + '/admin/crm');
    await page.getByRole('searchbox', { name: 'Search CRM client reference' }).fill('SYN-PAT-0102');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Safe CRM CSV' }).click();
    const csv = readFileSync(await (await download).path(), 'utf8');
    assert.match(csv, /SYN-PAT-0102/);
    assert.doesNotMatch(csv, /SYN-PAT-010[13]|PaymentRef|diagnosis|prescription|phone|email/i);
    assert.equal(csv.trim().split('\r\n').length, 2);
  },
);

scenario('registration rejects invalid mobile numbers before submission', 390, async (page) => {
  await page.goto(origin + '/login');
  await page.getByRole('button', { name: /First-Time Patient/ }).click();
  await page.getByPlaceholder('Patient full name').fill('Synthetic Test');
  for (const invalid of ['99999', '99999999999', '9999999999abc']) {
    await page.getByPlaceholder('10-digit Indian mobile').fill(invalid);
    await page.getByRole('button', { name: 'Validate Registration' }).click();
    assert.ok(
      await page.getByText(/Enter full name .*10-digit Indian/).isVisible(),
      `expected invalid mobile: ${invalid}`,
    );
    assert.equal(await page.getByText(/Registration inputs validated/).count(), 0);
  }
});

scenario('POS rejects invalid cash instead of crashing the workspace', 375, async (page) => {
  await page.goto(origin + '/admin/pos');
  for (const value of ['-1', '1.5', '9007199254740992', '']) {
    await page.locator('#pos-cash-paise').fill(value);
    assert.equal(await page.getByText('Workspace Recovery Boundary').count(), 0);
    assert.equal(await page.locator('#pos-cash-paise').getAttribute('aria-invalid'), 'true');
    assert.ok(await page.getByRole('button', { name: /Record Split Tender/ }).isDisabled());
  }
});

scenario('unknown booking cannot fall back to a different patient appointment', 1440, async (page) => {
  await page.goto(origin + '/patient/bookings/UNKNOWN');
  const preview = page.getByRole('button', { name: /Preview as PATIENT/ });
  await page.locator('h1').first().waitFor();
  if (await preview.count()) await preview.click();
  await page.getByText(/Booking unavailable/).waitFor();
  assert.equal(await page.getByRole('button', { name: /Confirm Cancellation/ }).count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /APT-SYN-1001/);
});

scenario('queue display never calls an appointment based on list position', 390, async (page) => {
  await page.goto(origin + '/display/queue');
  await page.getByText('T-01', { exact: true }).first().waitFor();
  assert.equal(await page.getByText('NOW CALLING', { exact: true }).count(), 0);
  assert.equal(await page.getByText(/SYN-PAT/).count(), 0);
});

scenario(
  'modal closes on Escape and returns keyboard focus without leaking draft identity',
  320,
  async (page) => {
    await page.goto(origin);
    const open = page.getByRole('button', { name: /Book Appointment/i }).first();
    await open.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('input[type=tel]').fill('9999999999');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await open.evaluate((el) => document.activeElement === el));
    await open.click();
    assert.equal(await dialog.locator('input[type=tel]').inputValue(), '');
  },
);

// Exercise each initially visible control from a fresh screen state. Layout controls
// shared across pages are exercised once per layout. External links are never opened.
scenario('route control sweep: navigation, forms and dashboard actions', 1440, async (initialPage) => {
  const context = initialPage.context();
  const shared = new Set<string>();
  const profile = { navigations: 0, navigationMs: 0, remounts: 0, remountMs: 0 };
  const counts = { buttons: 0, disabled: 0, links: 0, fields: 0, forms: 0 };
  // Release each route's renderer after its control sweep. Keep the same context,
  // error collection, network restrictions and cross-route inventory throughout.
  for (const screen of SCREEN_REGISTRY) {
    const page = screen === SCREEN_REGISTRY[0] ? initialPage : await context.newPage();
    // Install after tab creation: the initial about:blank has an opaque origin.
    await page.addInitScript(() => sessionStorage.clear());
    const path = screen.routePattern.replace(':id', 'APT-SYN-1001');
    const reset = async (warm = false) => {
      const started = performance.now();
      if (!warm) {
        await page.goto(origin + path, {waitUntil:'domcontentloaded'});
        profile.navigations++;
      } else {
        assert.equal(new URL(page.url()).origin, origin);
        await remount(page, path);
        profile.remounts++;
      }
      await page.locator('h1:visible,h2:visible').first().waitFor();
      assert.equal(new URL(page.url()).pathname,path);
      const role = page.getByRole('button', { name: /^Preview as / });
      if (await role.count()) await role.first().click();
      if (warm) profile.remountMs += Math.round(performance.now()-started);
      else profile.navigationMs += Math.round(performance.now()-started);
    };
    await reset();
    const inventory = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button'))
        .filter((el) => !!el.getClientRects().length)
        .map((button, index) => ({
          index,
          disabled: button.matches(':disabled'),
          label: button.getAttribute('aria-label') || button.innerText.trim(),
          shared: !!button.closest('header,aside:not(main aside),footer'),
        }));
      const links = Array.from(document.querySelectorAll('a')).filter((el) => !!el.getClientRects().length);
      const inputs = Array.from(document.querySelectorAll('input,select,textarea')).filter(
        (el) => !!el.getClientRects().length,
      );
      return {
        buttons,
        links: links.length,
        fields: inputs.length,
        forms: Array.from(document.forms).filter((el) => !!el.getClientRects().length).length,
        valid:
          links.every(
            (a) =>
              !!a.getAttribute('href') &&
              (a.hash
                ? !!document.getElementById(a.hash.slice(1))
                : ['tel:', 'https:', 'mailto:'].includes(a.protocol)),
          ) && inputs.every((el) => el.matches(':disabled') || (el as HTMLElement).tabIndex >= 0),
      };
    });
    counts.links += inventory.links;
    counts.forms += inventory.forms;
    counts.fields += inventory.fields;
    assert.ok(inventory.valid, `broken link or unreachable field at ${path}`);
    let dirty = false;
    for (const b of inventory.buttons) {
      if (b.disabled) {
        counts.disabled++;
        continue;
      }
      const key = screen.layout + ':' + b.label;
      if (b.shared && shared.has(key)) continue;
      if (b.shared) shared.add(key);
      if (dirty) await reset(true);
      const button = page.locator('button:visible').nth(b.index);
      const label = await button.evaluate(
        (el) => el.getAttribute('aria-label') || (el as HTMLElement).innerText.trim(),
      );
      assert.equal(label, b.label, `control changed on reset: ${path} #${b.index}`);
      assert.ok(label, `unlabelled control at ${path} #${b.index}`);
      await button.click();
      counts.buttons++;
      dirty = true;
      assert.equal(await page.getByText('Workspace Recovery Boundary').count(), 0, `${path} #${b.index}`);
      assert.equal(await page.getByText('Page not found', { exact: true }).count(), 0, `${path} #${b.index}`);
    }
    await page.close();
  }
  console.log('Control inventory', JSON.stringify(counts));
  console.log('Control reset profile', JSON.stringify(profile));
  assert.equal(profile.navigations, SCREEN_REGISTRY.length);
  assert.ok(counts.buttons >= 565 && counts.fields >= 79 && counts.forms >= 5 && counts.links >= 18);
});

scenario(
  'checkout retry retains its key across reload and unresolved payment blocks another submission',
  390,
  async (page) => {
    await page.goto(origin + '/checkout');
    const submit = page.getByRole('button', { name: 'Submit Verified Server Checkout' });
    const draft = () =>
      page.evaluate(() => JSON.parse(sessionStorage.getItem('precure_pending_booking_intent_v1') ?? '{}'));
    await submit.click();
    const first = await draft();
    assert.ok(first.requestKey);
    await page.reload();
    await submit.click();
    assert.equal((await draft()).requestKey, first.requestKey);
    await page.locator('#resume-payment-ref').fill('SYN-UNKNOWN');
    await page.getByRole('button', { name: 'Verify / Resume Payment' }).click();
    await page.reload();
    await page.locator('#resume-payment-ref').fill('');
    assert.ok(await submit.isDisabled());
  },
);

scenario(
  'lab workflow preserves stages on backend rejection and disables offline actions',
  1440,
  async (page) => {
    await page.goto(origin + '/lab');
    const processing = page.getByRole('button', { name: 'Mark Processing' });
    const verify = page.getByRole('button', { name: 'Verify Results' });
    assert.ok(await processing.first().isEnabled());
    assert.ok(await verify.first().isDisabled());
    assert.ok(await processing.nth(1).isDisabled());
    assert.ok(await verify.nth(1).isEnabled());
    await processing.first().click();
    await page.getByText(/lab stage unchanged/).waitFor();
    assert.ok(await verify.first().isDisabled());
    await page.getByRole('button', { name: 'Offline', exact: true }).click();
    assert.ok(await processing.first().isDisabled());
    await page.getByRole('button', { name: 'Reconnect Preview' }).click();
    assert.ok(await processing.first().isEnabled());
  },
);

scenario(
  'staff queue requires a practitioner and never advances after failed dispatch',
  1440,
  async (page) => {
    await page.goto(origin + '/staff/queue');
    const next = page.getByRole('button', { name: /Atomic Call Next/ });
    await next.click();
    await page.getByText(/Choose a practitioner before calling/).waitFor();
    await page.getByLabel('Practitioner for Call Next and availability').selectOption('res-syn-01');
    await next.click();
    await page.getByText(/WAITING -> CALLED.*queue state remains unchanged/).waitFor();
  },
);

scenario(
  'patient must reconfirm a changed reschedule window and cannot claim a refund offline',
  390,
  async (page) => {
    await page.goto(origin + '/patient/bookings/APT-SYN-1001');
    const cancel = page.getByRole('button', { name: /Confirm Cancellation/ });
    assert.ok(await cancel.isDisabled());
    const accept = page.getByRole('checkbox', { name: /I have reviewed/ });
    await accept.check();
    assert.ok(await cancel.isEnabled());
    await page.locator('#reschedule-window-select').selectOption({ index: 1 });
    assert.ok(await cancel.isDisabled());
    await accept.check();
    await cancel.click();
    assert.equal(await page.getByText(/Cancellation request received/).count(), 0);
  },
);

scenario(
  'package details transfer selection to booking; sign-in draft omits contact fields',
  375,
  async (page) => {
    await page.goto(origin + '/packages');
    await page.getByRole('button', { name: 'Details', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Book Now' }).click();
    await page.waitForURL(origin + '/book');
    const item = await page.locator('#book-service').inputValue();
    assert.match(item, /^PKG-/);
    await page.goto(origin);
    await page
      .getByRole('button', { name: /Book Appointment/i })
      .first()
      .click();
    const selected = await page.locator('#booking-service').inputValue();
    const submit = page.getByRole('button', { name: /Continue to sign in/ });
    if ((await submit.count()) === 0) await page.locator('#booking-branch').selectOption({ index: 1 });
    await page.locator('#booking-patient-name').fill('Synthetic Example');
    await page.locator('#booking-patient-phone').fill('9000000000');
    await submit.click();
    await page.waitForURL(origin + '/login');
    const raw = await page.evaluate(() => sessionStorage.getItem('precure_pending_booking_intent_v1'));
    assert.ok(raw);
    assert.doesNotMatch(raw, /Synthetic Example|9000000000/);
    assert.equal(JSON.parse(raw).itemId, selected);
  },
);

scenario(
  'manual desk form and unavailability fail without claiming a booking or notification',
  1440,
  async (page) => {
    await page.goto(origin + '/staff/bookings');
    const form = page.locator('form').filter({ has: page.getByLabel('Synthetic patient reference') });
    const save = form.locator('button[type=submit]');
    await page.getByLabel('Synthetic patient reference').fill('');
    assert.ok(await save.isDisabled());
    await page.getByLabel('Synthetic patient reference').fill('SYN-PAT-DESK-02');
    await save.click();
    assert.match(await page.getByRole('alert').first().innerText(), /BACKEND_NOT_CONFIGURED/);
    await page.goto(origin + '/staff/queue');
    const mark = page.getByRole('button', { name: 'Mark Practitioner Unavailable' });
    assert.ok(await mark.isDisabled());
    await page.getByLabel('Practitioner for Call Next and availability').selectOption('res-syn-01');
    await mark.click();
    await page.getByText(/live schedule was not altered/).waitFor();
  },
);
