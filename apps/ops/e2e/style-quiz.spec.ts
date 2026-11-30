// R2-13's style quiz from Ops (style-quiz.md §4): a room photo uploaded as a catalogue image and
// tagged with a style and a room, its words changed and the photo retired in its row; the styles
// and rooms page lists the seeded terms. The photo is retired at the end so runs do not fill the
// quiz. Needs the local stack with the seed (the admin has catalogue:manage).
import { expect, test } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

/** A 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('Ops add a style photo, edit its words and retire it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const alt = `Ops spec pale oak living room ${Date.now().toString(36)}`;

  await page.goto('/catalogue/style-terms');
  await expect(page.getByRole('heading', { level: 1, name: 'Styles and rooms' })).toBeVisible();
  await expect(page.getByLabel('Label of scandinavian')).toHaveValue('Scandinavian');
  await noSeriousViolations(page);

  await page.getByRole('link', { name: 'Style photos' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Style photos' })).toBeVisible();
  await page
    .getByLabel('Upload an image')
    .setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('room.png uploaded. Save to keep it.')).toBeVisible();
  await page.getByLabel('Style', { exact: true }).selectOption('scandinavian');
  await page.getByLabel('Room', { exact: true }).selectOption('living');
  await page.getByLabel('Words for people who cannot see it').fill(alt);
  await page.getByRole('button', { name: 'Add photo' }).click();
  await expect(page.getByText('Photo added to the quiz.')).toBeVisible();
  await noSeriousViolations(page);

  const row = page.getByRole('row').filter({ has: page.getByRole('img', { name: alt }) });
  await row.getByRole('textbox').fill(`${alt}, morning light`);
  await row.getByRole('combobox', { name: /status$/ }).selectOption('retired');
  await row.getByRole('button', { name: /^Save photo/ }).click();
  await expect(page.getByText('Photo saved.')).toBeVisible();
  const saved = page
    .getByRole('row')
    .filter({ has: page.getByRole('img', { name: `${alt}, morning light` }) });
  await expect(saved.getByRole('combobox', { name: /status$/ })).toHaveValue('retired');
});
