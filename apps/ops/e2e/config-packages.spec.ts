// Configuration packages in the console (adaptability.md §10.1, §10.4; FG-11), until now the command
// line's only: the admin exports the custom fields and settings in force as a file (a download),
// compares that file with what is here (nothing stored: every item the same as here), imports it
// (an open import whose items are all "Same as here", so none may be accepted and activating says
// to accept one first), then discards it. Two-person activation is proven by core-api's
// config-packages test and Ops' config-packages app test; here the page's words for it are read.
// Needs the local stack (see playwright.config.ts) with the seed: the admin holds customise:read,
// customise:manage and config:read. The seed stores no setting a package carries (code defaults do
// not travel), so the spec first stores the shipped product name: one setting in force, whatever ran
// before it. Each run's export carries its own time, so its file is new to the stack. Axe finds no
// serious violations on the pages.
import { readFile } from 'node:fs/promises';
import { brand } from '@brand/config';
import { expect, test } from '@playwright/test';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

test('a package is exported, compared, imported and discarded from the console', async ({
  page,
}) => {
  await signIn(page);
  // A carried setting in force, so the package has an item: the shipped value, stored as a new value
  // (values are never edited in place), changes nothing the apps show.
  const stored = await coreApi(await staffSession(page)).POST('/admin/settings/{key}/values', {
    params: { path: { key: 'brand.names.product' } },
    body: { value: brand.names.product, note: 'E2E: a setting in force for the package' },
  });
  expect(stored.data?.status, JSON.stringify(stored.error)).toBe('active');
  await page.goto('/settings/packages');
  await expect(
    page.getByRole('heading', { name: 'Configuration packages', level: 1 }),
  ).toBeVisible();
  await noSeriousViolations(page);

  // Export: the kinds ticked in its dialog, downloaded as core-api wrote the file.
  await page.getByRole('link', { name: 'Export' }).click();
  const exporting = page.getByRole('dialog', { name: 'Export a package' });
  await exporting.getByLabel('Commercial and brand settings in force').check();
  await exporting.getByLabel('Custom field', { exact: true }).check();
  const downloading = page.waitForEvent('download');
  await exporting.getByRole('button', { name: 'Download the file' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const content = await readFile((await download.path())!, 'utf8');
  expect(JSON.parse(content)).toMatchObject({ format: 'brand:config-package/1' });

  // Compare: read against what is here, nothing stored.
  await page.goto('/settings/packages?dialog=import');
  const importing = page.getByRole('dialog', { name: 'Compare or import a package' });
  const choose = () =>
    importing.getByLabel(/^Package file/).setInputFiles({
      name: 'export.json',
      mimeType: 'application/json',
      buffer: Buffer.from(content),
    });
  await choose();
  await importing.getByRole('button', { name: 'Compare first' }).click();
  await expect(importing.getByText('Compared, nothing stored.')).toBeVisible();
  await expect(importing.getByText(/0 new, 0 changed, 0 in conflict/)).toBeVisible();

  // Import: an open import of items all the same as here.
  await choose();
  await importing.getByRole('button', { name: 'Import' }).click();
  await expect(page).toHaveURL(/\/settings\/packages\/cpi_[0-9A-Z]{26}\?notice=cpk_imported/);
  await expect(page.getByText('Open: deciding')).toBeVisible();
  await expect(page.getByText('Accept at least one item to activate.')).toBeVisible();
  const items = page.getByRole('table', { name: 'Items in this package' });
  await expect(items.getByText('Same as here').first()).toBeVisible();
  await expect(items.getByRole('button', { name: /^Accept/ })).toHaveCount(0);
  await noSeriousViolations(page);

  // Discard: asked again, then closed with nothing changed.
  await page.getByText('Discard the import…').click();
  await page.getByRole('button', { name: 'Yes, discard the import' }).click();
  await expect(page.getByText('Import discarded. Its drafts are withdrawn')).toBeVisible();
  await expect(page.getByText('Discarded', { exact: true }).first()).toBeVisible();
});
