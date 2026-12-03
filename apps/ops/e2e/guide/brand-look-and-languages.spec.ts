// The guide's flow for how the platform looks and speaks: the product renamed and recoloured in the
// Settings console's Brand groups, the console following within its minute's cache, the light and
// dark themes, and a new language added, translated by a spreadsheet import and made live by two
// people. Derived from brand.spec.ts (the shipped name and colour put back after, and waited for, so
// the flows after this one show the shipped brand), theme.spec.ts and languages.spec.ts (the second
// Ops member holds the admin role for the run and gets their own roles back after). The console's
// own name in its sidebar is read by its link's name, which no spec reads yet (console-user.tsx's
// ConsoleBrand renders it).
//
// In every edition (docs/design/editions.md §7), with all eight steps: the flow works only in this
// console, and no step opens the website, Pro or Seller Hub. The words beside the rename name the
// apps that follow it, so in one product they name that product's app alone (Pro is Projects',
// Seller Hub Materials', editions.md §2.1).
import { brand } from '@brand/config';
import { I18N_MANIFEST } from '@platform/contracts/i18n-manifest';
import {
  KNOWN_LANGUAGES,
  languagesFrom,
  type LanguageCode,
  type Script,
} from '@platform/contracts/locales';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { languageName, packCsv, percentOf, type AppMessages } from '../../src/lib/languages';
import { coreApi, signIn, staffSession } from '../support';
import { guide, notice, OPS, secondStaff, setRoles } from './guide-kit';

const shot = guide('brand-look-and-languages');
const NAME = 'Sample Homes';
const PRIMARY = '#7a2e8e';
const LIST = 'i18n.languages.list';
/**
 * The partners' apps as the captions name them, by edition; Combined's are the words the guide
 * has always printed.
 */
const PARTNER_APPS = {
  combined: {
    names: 'the names of the professionals’ and sellers’ apps',
    apps: 'the professionals’ and sellers’ apps',
  },
  materials: { names: 'the name of the sellers’ app', apps: 'the sellers’ app' },
  projects: { names: 'the name of the professionals’ app', apps: 'the professionals’ app' },
}[specEdition(process.env)];
/** Languages whose plural categories are English's, each with a word in its script. */
const CANDIDATES: LanguageCode[] = [
  'ta',
  'te',
  'ml',
  'mr',
  'gu',
  'bn',
  'or',
  'as',
  'ne',
  'pa',
  'ur',
];
const WORDS: Partial<Record<Script, string>> = {
  Tamil: 'சொல்',
  Telugu: 'పదం',
  Malayalam: 'വാക്ക്',
  Devanagari: 'शब्द',
  Gujarati: 'શબ્દ',
  Bengali: 'শব্দ',
  Odia: 'ଶବ୍ଦ',
  Gurmukhi: 'ਸ਼ਬਦ',
  Arabic: 'لفظ',
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The console's own name in its sidebar, once its minute's cache of the brand turns over. */
async function consoleNamed(page: Page, name: string) {
  await expect(async () => {
    await page.goto('/admin/staff');
    await expect(
      page.getByRole('link', { name: new RegExp(`^${escapeRegExp(name)}`) }).first(),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 100_000, intervals: [5_000] });
}

async function restoreBrand(token: string) {
  const api = coreApi(token);
  for (const [key, value] of [
    ['brand.names.product', brand.names.product],
    ['brand.theme.colors.primary', brand.theme.colors.primary],
  ] as const) {
    const restored = await api.POST('/admin/settings/{key}/values', {
      params: { path: { key } },
      body: { value, note: 'Back to the shipped brand after the guide' },
    });
    expect(restored.data?.status, JSON.stringify(restored.error)).toBe('active');
  }
}

/** The list's value in force and the drafts of it waiting (languages.spec). */
async function listSetting(token: string) {
  const { data } = await coreApi(token).GET('/admin/settings', { params: { query: { q: LIST } } });
  const listing = data!.settings.find((s) => s.key === LIST);
  return {
    value: listing?.scopes.find((s) => s.scope === 'default')?.value,
    drafts: listing?.drafts ?? [],
  };
}

/** A language this run may add: not on the list, no pack drafted or in force. */
async function freshLanguage(token: string): Promise<LanguageCode> {
  const { value } = await listSetting(token);
  const listed = new Set(languagesFrom(value).map((e) => e.code));
  const packs = await coreApi(token).GET('/admin/customise/items', {
    params: { query: { kind: 'translation_pack' } },
  });
  const packed = new Set(packs.data!.items.map((i) => i.key));
  const code = CANDIDATES.find((c) => !listed.has(c) && !packed.has(c));
  if (!code) throw new Error('every candidate language is in use on this stack: pnpm db:reset');
  return code;
}

/** Messages for the first 92% of the website's keys: a word in the script, then the English. */
function translated(word: string) {
  const keys = Object.entries(I18N_MANIFEST.web.namespaces).flatMap(([namespace, { keys }]) =>
    Object.entries(keys).map(([key, entry]) => ({ namespace, key, entry })),
  );
  const count = Math.ceil(keys.length * 0.92);
  const messages: AppMessages = {};
  for (const { namespace, key, entry } of keys.slice(0, count)) {
    messages[namespace] = { ...messages[namespace], [key]: `${word} ${entry.en}` };
  }
  return { messages, count, total: keys.length };
}

/** A second person activates the one draft the page offers. */
async function activateOne(page: Page, url: string) {
  await page.goto(url);
  await page.locator('summary', { hasText: 'Activate…' }).first().click();
  await page.getByRole('button', { name: /^Yes, activate/ }).click();
  // The notice's own words: `hasText` is a case-blind substring, and the waiting revision's alert
  // (also a status) says "until one is activated." before the activation has happened (FE-09).
  await expect(notice(page, 'Activated. It')).toBeVisible();
}

test('guide: rename and recolour the platform, choose a theme and add a language', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signIn(page);
  const adminToken = await staffSession(page);
  const second = await secondStaff();
  let other: BrowserContext | undefined;
  let renamed = false;

  try {
    await page
      .getByRole('navigation', { name: 'Ops modules' })
      .getByRole('link', { name: 'Settings', exact: true })
      .click();
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    await expect(nav.getByText('Brand', { exact: true })).toBeVisible();

    // The product's name, then its primary colour.
    await nav.getByRole('link', { name: 'Names', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Names', level: 1 })).toBeVisible();
    const name = page.locator('[id="brand.names.product"]');
    await expect(name.getByText('One person decides, in force at once.')).toBeVisible();
    await name.getByRole('link', { name: 'Change Product name' }).click();
    await name.getByLabel('New value: Product name', { exact: true }).fill(NAME);
    await shot(
      page,
      1,
      'Rename the product',
      `The product’s name, and ${PARTNER_APPS.names}, are settings. Type the new name and save; no release is needed.`,
    );
    renamed = true;
    await name.getByRole('button', { name: 'Save Product name' }).click();
    await expect(notice(page, 'The new value is in force now')).toBeVisible();

    await nav.getByRole('link', { name: 'Colours', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Colours', level: 1 })).toBeVisible();
    const primary = page.locator('[id="brand.theme.colors.primary"]');
    await primary.getByRole('link', { name: 'Change Primary' }).click();
    const picker = primary.getByLabel('New value: Primary', { exact: true });
    await expect(picker).toHaveAttribute('type', 'color');
    await picker.fill(PRIMARY);
    await primary.getByRole('button', { name: 'Save Primary' }).click();
    await expect(notice(page, 'The new value is in force now')).toBeVisible();
    await shot(
      page,
      2,
      'Choose the brand colour',
      'Pick the primary colour with the colour picker. Every app builds its colours from it and keeps text readable against it.',
    );

    await consoleNamed(page, NAME);
    await shot(
      page,
      3,
      'Every app follows within a minute',
      `Within a minute the website and ${PARTNER_APPS.apps} show the new name and colour, and this console shows the new name. The console keeps its own fixed colours, so staff screens look the same for every brand.`,
    );
  } finally {
    if (renamed) await restoreBrand(adminToken);
  }
  // The console back on the shipped name before the theme and language steps capture it, and
  // before the next flow does.
  await consoleNamed(page, brand.names.product);

  // The theme, kept for this browser.
  const theme = (label: 'System' | 'Light' | 'Dark') =>
    page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: label });
  await theme('Dark').click();
  await expect(theme('Dark')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await shot(
    page,
    4,
    'Work in the light or dark theme',
    'The switch in the top bar keeps System, Light or Dark for this browser. System follows the device’s own setting.',
  );
  await theme('System').click();
  await expect(theme('System')).toHaveAttribute('aria-pressed', 'true');

  // A language: added, translated by a spreadsheet, reviewed and made live by two people.
  try {
    expect(
      (await setRoles(adminToken, second.userId, [...new Set([...second.roles, 'admin'])])).response
        .status,
    ).toBe(200);
    const theirs = await secondStaff();
    for (const draft of (await listSetting(adminToken)).drafts) {
      const token = draft.createdBy === theirs.userId ? theirs.token : adminToken;
      await coreApi(token).POST('/admin/settings/values/{id}/withdraw', {
        params: { path: { id: draft.id } },
      });
    }
    const code = await freshLanguage(adminToken);
    const language = languageName(code);
    const word = WORDS[KNOWN_LANGUAGES[code].script]!;
    const languageUrl = `/settings/languages/${code}`;
    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();

    await page.goto('/settings');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .locator('a[href="/settings/languages"]')
      .click();
    await expect(page.getByRole('heading', { name: 'Languages', level: 1 })).toBeVisible();
    await page.getByLabel('Language', { exact: true }).selectOption({ label: language });
    await page.getByRole('button', { name: 'Add as a draft language' }).click();
    await expect(notice(page, 'Saved as a draft')).toBeVisible();
    await expect(page.getByText(`${language}: added as Draft`)).toBeVisible();
    await shot(
      page,
      5,
      'Add a language',
      'Choose a language to add. It starts as a draft that customers cannot see, and a second admin confirms the change.',
    );
    await activateOne(them, '/settings/languages');
    await expect(them.locator(`tr[data-language="${code}"]`)).toContainText('Draft');

    const { messages, count, total } = translated(word);
    const expected = percentOf(count, total);
    await page.goto(languageUrl);
    await expect(page.getByRole('heading', { name: language, level: 1 })).toBeVisible();
    await page.getByLabel(/^Pack file/).setInputFiles({
      name: `pack-${code}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(packCsv(I18N_MANIFEST, { apps: { web: messages } })),
    });
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    await expect(page.getByText('Checked.')).toBeVisible();
    await expect(
      page.getByText(`Website ${expected}% (${count} of ${total} keys)`).first(),
    ).toBeVisible();
    await shot(
      page,
      6,
      'Import the translations',
      'Export the spreadsheet of every phrase with its English beside it, have it translated, then check the file. The check shows how much is covered and any phrase that would break.',
      { fullPage: true },
    );
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(notice(page, 'Pack imported and in force')).toBeVisible();
    await expect(page.getByText('Not reviewed').first()).toBeVisible();

    await page.getByLabel('Reviewed by').fill('Lakshmi Narayanan, translator');
    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await expect(notice(page, 'Marked reviewed, as a draft')).toBeVisible();
    await expect(page.getByText('You drafted this, so someone else activates it.')).toBeVisible();
    await shot(
      page,
      7,
      'Record the translator’s review',
      'Name who reviewed the translation. The review is a new revision, and someone other than you activates it.',
    );
    await activateOne(them, languageUrl);
    await expect(them.getByText('Reviewed by Lakshmi Narayanan, translator').first()).toBeVisible();

    await page.goto(languageUrl);
    await page.getByRole('button', { name: `Make live ${language}` }).click();
    await expect(notice(page, 'Saved as a draft')).toBeVisible();
    await activateOne(them, languageUrl);
    const served = await coreApi(adminToken).GET('/v1/i18n/languages');
    expect(served.data!.languages.find((l) => l.code === code)?.status).toBe('live');
    await shot(
      them,
      8,
      'Make the language live',
      'When the translation is ready, ask for the language to go live; a second admin confirms it and customers can choose it.',
    );
  } finally {
    await other?.close();
    await setRoles(adminToken, second.userId, second.roles);
  }
});
