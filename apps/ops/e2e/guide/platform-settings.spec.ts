// The guide's flow for configuring the platform without code: the Settings console, a setting
// changed in its generated form and its history, the cities and their readiness, a document
// template checked, a configuration package compared, and a rule pack of tax values imported,
// reviewed and activated by a second person. Derived from settings.spec.ts (the shipped value put
// back after), cities.spec.ts (Hyderabad paused and resumed), config-console.spec.ts (the check,
// without saving a revision), config-packages.spec.ts (the export and the comparison, which stores
// nothing) and rule-packs.spec.ts (its first pack; the admin and the second Ops member hold the
// finance role for the run and get their own roles back after).
//
// In every edition (docs/design/editions.md §7), with all ten steps under their own numbers and
// titles. Two steps work on what one product alone has, so each edition takes its own: the setting
// changed (the shop's samples cap is Materials') and the document checked (the toolkit's quote is
// Projects'). A product's tree has only its own settings and documents on the register, so the
// other product's would be refused there (SETTING_INVALID).
import { readFile } from 'node:fs/promises';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { coreApi, signIn, staffSession } from '../support';
import { guide, notice, OPS, seededAdmin, secondStaff, setRoles } from './guide-kit';

const shot = guide('platform-settings');
const EDITION = specEdition(process.env);
/**
 * The setting the flow changes and puts back: a limit one person decides, in force at once, a
 * whole number of at most 20, in a group of the Settings menu. The samples in a customer's sample
 * box, as settings.spec changes it; without Materials, the files a customer attaches to a project
 * request.
 */
const SETTING =
  EDITION === 'projects'
    ? {
        key: 'projects.request.max_attachments',
        group: 'Requests',
        label: 'Files per request',
        shipped: 10,
        value: '5',
        note: 'Fewer files while each one is checked by hand',
        back: 'Back to the shipped limit after the guide',
      }
    : {
        key: 'commerce.samples.max_per_order',
        group: 'Samples',
        label: 'Samples per order',
        shipped: 5,
        value: '3',
        note: 'Fewer samples while stock is low',
        back: 'Back to the shipped cap after the guide',
      };
/**
 * A document one person may change, and the documents step 5 names: the toolkit's quote with
 * Projects, else the buyer's payment receipt (config-console.spec).
 */
const DOCUMENT =
  EDITION === 'materials'
    ? { kind: 'receipt.payment', printed: 'Invoices, receipts' }
    : { kind: 'toolkit.quote', printed: 'Quotes, invoices' };
const DAY_MS = 86_400_000;
/** Far enough that nothing else on the stack reads the pack's rows (rule-packs.spec). */
const FAR = Date.parse('2099-04-01T00:00:00+05:30');
const TCS = 'tax.gst_tcs.rate_bps';
const EWAY = 'tax.eway.threshold_paise';

/** The rows a run's pack carries: a start no earlier row of these keys has, values that change. */
async function plan(token: string) {
  const history = async (key: string) =>
    (
      await coreApi(token).GET('/admin/settings/{key}/history', { params: { path: { key } } })
    ).data!.values.filter((v) => v.status === 'active' && v.validFrom);
  const rows = [...(await history(TCS)), ...(await history(EWAY))];
  const latest = Math.max(FAR - DAY_MS, ...rows.map((r) => Date.parse(r.validFrom!)));
  const start = latest + DAY_MS;
  const inForce = (key: string, scope: string, at: number) =>
    rows
      .filter((r) => r.key === key && r.scope === scope && Date.parse(r.validFrom!) <= at)
      .sort((a, b) => Date.parse(b.validFrom!) - Date.parse(a.validFrom!))[0]?.value;
  const before = inForce(TCS, 'default', Date.parse(`${day(start - DAY_MS)}T12:00:00+05:30`));
  expect(before, 'the TCS rate in force before the pack').toBeDefined();
  return {
    start,
    before: Number(before),
    tcs: inForce(TCS, 'default', start) === 100 ? 75 : 100,
    eway: inForce(EWAY, 'state:29', start) === 10000000 ? 9000000 : 10000000,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();
const day = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

/**
 * A pack from `start`: TCS and Karnataka's e-way threshold, and the GST rates (to be excluded). Its
 * golden cases pass on the register alone as well as with the rows accepted, so the import reads
 * clean before any row is decided: TCS the day before the change (the rate in force then), and a
 * Karnataka load above every threshold either way (a case reads its key whatever its date).
 */
function packFile(start: number, values: { before: number; tcs: number; eway: number }) {
  const tcsPaise = String((1000000 * values.before) / 10000);
  return JSON.stringify({
    pack: 'IN-GST-2099',
    version: 1,
    country: 'IN',
    title: `GST changes from ${day(start)}`,
    rows: [
      { key: TCS, value: values.tcs, validFrom: iso(start), citation: 'Notification: TCS rate' },
      {
        key: EWAY,
        scope: 'state:29',
        value: values.eway,
        validFrom: iso(start),
        citation: 'Notification: Karnataka, within the state',
      },
      {
        key: 'tax.gst.allowed_rates_bps',
        value: [0, 500, 1800, 4000],
        validFrom: iso(start),
        citation: 'Notification: the rates',
      },
    ],
    cases: [
      {
        name: 'TCS on ₹10,000 the day before',
        check: 'settlement',
        input: { at: day(start - DAY_MS), taxablePaise: '1000000', supplyGstPaise: '180000' },
        expect: { tcsPaise },
      },
      {
        name: 'Karnataka within the state, ₹1,50,000',
        check: 'eway',
        input: {
          at: day(start + 30 * DAY_MS),
          valuePaise: '15000000',
          origin: 'KA',
          destination: 'KA',
        },
        expect: { required: true },
      },
    ],
  });
}

async function decide(page: Page, button: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(notice(page, 'Decision saved.')).toBeVisible();
}

test('guide: configure the platform from the Settings console', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page);
  const adminToken = await staffSession(page);
  const admin = await seededAdmin(adminToken);
  const second = await secondStaff();
  let other: BrowserContext | undefined;

  try {
    await settingsAndCities(page);
    await documentsAndPackages(page);

    // A rule pack: Finance imports and decides it; a second person activates it.
    expect(
      (await setRoles(adminToken, admin.userId, [...admin.roles, 'finance'])).response.status,
    ).toBe(200);
    expect(
      (await setRoles(adminToken, second.userId, [...second.roles, 'finance'])).response.status,
    ).toBe(200);
    await signIn(page);
    const token = await staffSession(page);
    const theirs = await secondStaff();
    const run = await plan(token);
    await page.goto('/settings/packs');
    await expect(page.getByRole('heading', { name: 'Rule packs', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Import a pack' }).click();
    await page
      .getByRole('dialog')
      .getByLabel(/^Pack file/)
      .setInputFiles({
        name: 'IN-GST-2099.json',
        mimeType: 'application/json',
        buffer: Buffer.from(packFile(run.start, run)),
      });
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(notice(page, 'Pack imported as a draft')).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/packs\/cfp_/);
    const packUrl = page.url().replace(/\?.*$/, '');
    await expect(page.getByRole('heading', { name: 'IN-GST-2099 v1', level: 1 })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'TCS on ₹10,000' })).toContainText(
      'Passes',
    );
    await shot(
      page,
      8,
      'Import a rule pack of tax values',
      'When tax rates or limits change, Finance imports them as a rule pack. Each row shows the value, the date it applies from and the notification behind it.',
      { fullPage: true },
    );
    await decide(page, 'Accept GST TCS');
    await decide(page, 'Accept E-way bill above (state:29)');
    await decide(page, 'Exclude GST rates in force');
    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await expect(notice(page, 'Pack reviewed')).toBeVisible();
    await expect(
      page.getByText('You imported, decided or reviewed this pack, so someone else activates it.'),
    ).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'TCS on ₹10,000' })).toContainText(
      'Passes',
    );
    await shot(
      page,
      9,
      'Accept or exclude each row, then review',
      'Accept the rows that apply and exclude the rest. Worked examples in the pack must pass. Whoever reviewed a pack cannot activate it.',
      { fullPage: true },
    );

    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();
    await them.goto(packUrl);
    await them.getByText('Activate…').click();
    await them.getByRole('button', { name: 'Yes, activate', exact: true }).click();
    await expect(notice(them, 'Pack activated')).toBeVisible();
    await expect(them.getByText('Active', { exact: true })).toBeVisible();
    await expect(them.getByRole('row').filter({ hasText: 'Notification: TCS rate' })).toContainText(
      'Added from',
    );
    await shot(
      them,
      10,
      'A second person activates it',
      'A second member of Finance activates the pack in their own session. Only the accepted rows take effect, each from its own date.',
      { fullPage: true },
    );
  } finally {
    await other?.close();
    await setRoles(adminToken, admin.userId, admin.roles);
    await setRoles(adminToken, second.userId, second.roles);
    const restored = await coreApi(adminToken).POST('/admin/settings/{key}/values', {
      params: { path: { key: SETTING.key } },
      body: { value: SETTING.shipped, note: SETTING.back },
    });
    expect(restored.data?.status, JSON.stringify(restored.error)).toBe('active');
  }
});

/** Settings, a setting changed and its history, and the cities (settings.spec, cities.spec). */
async function settingsAndCities(page: Page) {
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Settings', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav.getByText('Storefront', { exact: true })).toBeVisible();
  await shot(
    page,
    1,
    'Open the Settings console',
    'Settings gathers everything the platform lets you change without code, grouped by area. Each setting says who decides it and when a change takes effect.',
  );

  await nav.getByRole('link', { name: SETTING.group, exact: true }).click();
  await expect(page.getByRole('heading', { name: SETTING.group, level: 1 })).toBeVisible();
  const card = page.locator(`[id="${SETTING.key}"]`);
  await expect(card.getByText('One person decides, in force at once.')).toBeVisible();
  await card.getByRole('link', { name: `Change ${SETTING.label}` }).click();
  const field = card.getByLabel(`New value: ${SETTING.label}`, { exact: true });
  await expect(field).toHaveAttribute('max', '20');
  await field.fill(SETTING.value);
  await card.getByLabel('Note (optional)', { exact: true }).fill(SETTING.note);
  await shot(
    page,
    2,
    'Change a setting',
    'Open a setting, enter the new value and an optional note. The form only accepts values the setting allows.',
  );
  await card.getByRole('button', { name: `Save ${SETTING.label}` }).click();
  await expect(notice(page, 'The new value is in force now')).toBeVisible();
  await expect(card.getByText(/Set by You, in force since/)).toBeVisible();
  await card.getByRole('link', { name: `History of ${SETTING.label}` }).click();
  await expect(
    page.getByRole('heading', { name: `History: ${SETTING.label}`, level: 1 }),
  ).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: SETTING.note }).first();
  await expect(row.locator('[data-slot="badge"]')).toHaveText('Active');
  await shot(
    page,
    3,
    'See every value it has had',
    'A setting’s history lists every value, who set it, when it took effect and the note they left. Values are never overwritten.',
  );

  // The Settings console has its own layout without the modules menu: go to Cities directly.
  await page.goto('/admin/cities');
  await expect(page.getByRole('heading', { name: 'Cities', level: 1 })).toBeVisible();
  const city = (slug: string) => page.locator(`tr[data-city="${slug}"]`);
  await expect(city('bengaluru')).toContainText('Live');
  await expect(city('chennai')).toContainText('Coming soon');
  await city('hyderabad').getByRole('button', { name: 'Pause Hyderabad' }).click();
  await expect(notice(page, 'City paused')).toBeVisible();
  await expect(city('hyderabad')).toContainText('Paused');
  await shot(
    page,
    4,
    'Open, pause and resume cities',
    'Each city shows whether it is ready: its state’s GST registration, its service area and the packages priced there. Pause a city to stop new work there, and resume it later.',
  );
  await city('hyderabad').getByRole('button', { name: 'Resume Hyderabad' }).click();
  await expect(notice(page, 'City launched')).toBeVisible();
  await expect(city('hyderabad')).toContainText('Live');
}

/** A document template checked, and a configuration package compared (config-console, -packages). */
async function documentsAndPackages(page: Page) {
  await page.goto('/settings/documents');
  await expect(page.getByRole('heading', { level: 1, name: 'Document templates' })).toBeVisible();
  await shot(
    page,
    5,
    'Edit the documents the platform prints',
    `${DOCUMENT.printed} and other documents are printed from templates you can edit here, in each language the platform offers.`,
  );
  await page.locator(`a[href="/settings/documents/${DOCUMENT.kind}"]`).click();
  const editor = page.getByRole('form', { name: `Template for ${DOCUMENT.kind}` });
  await expect(editor.getByLabel('HTML')).not.toBeEmpty();
  await editor.getByRole('button', { name: 'Check it' }).click();
  await expect(page.getByText('It passes every check activation runs.')).toBeVisible();
  await shot(
    page,
    6,
    'Check a template before saving',
    'Check a template to see that it passes every rule before it is used, and open a printed sample to see how it will look.',
    { fullPage: true },
  );

  await page.goto('/settings/packages');
  await expect(
    page.getByRole('heading', { name: 'Configuration packages', level: 1 }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Export' }).click();
  const exporting = page.getByRole('dialog', { name: 'Export a package' });
  await exporting.getByLabel('Commercial and brand settings in force').check();
  await exporting.getByLabel('Custom field', { exact: true }).check();
  const downloading = page.waitForEvent('download');
  await exporting.getByRole('button', { name: 'Download the file' }).click();
  const download = await downloading;
  const content = await readFile((await download.path())!, 'utf8');
  expect(JSON.parse(content)).toMatchObject({ format: 'brand:config-package/1' });
  await page.goto('/settings/packages?dialog=import');
  const importing = page.getByRole('dialog', { name: 'Compare or import a package' });
  await importing.getByLabel(/^Package file/).setInputFiles({
    name: 'export.json',
    mimeType: 'application/json',
    buffer: Buffer.from(content),
  });
  await importing.getByRole('button', { name: 'Compare first' }).click();
  await expect(importing.getByText('Compared, nothing stored.')).toBeVisible();
  await expect(importing.getByText(/0 new, 0 changed, 0 in conflict/)).toBeVisible();
  await shot(
    page,
    7,
    'Move a configuration between platforms',
    'Export the settings and fields in force as a file, and compare or import a file from another platform. Comparing first shows what would change, and stores nothing.',
    { target: importing },
  );
}
