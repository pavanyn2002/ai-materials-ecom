// R2-05 (docs/design/operations-gaps.md §3, §7): a seller proposes a product the catalogue lacks
// with its own photo of it, uploaded through Seller Hub's route as a private `product_photo`, and
// finds the proposal with its photo in the list. Ops accepting it into a product with that image
// is Ops' half (apps/ops). Axe finds no serious violations on the page.
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations, PNG, signUp } from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const BRAND = `E2E Photo Ceramics ${RUN}`;

/** Submits a server action and waits for its notice (and no error) in the URL. */
async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

test('a seller proposes a product with a photo and sees it in the list @materials', async ({
  page,
}) => {
  await signUp(page, `seller-proposal-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Proposals ${RUN}`);
  await act(page, 'Set up the business', 'org_created');

  await page.goto('/listings/proposals');
  await expect(page.getByRole('heading', { name: 'Product proposals' })).toBeVisible();
  const form = page.locator('form', {
    has: page.getByRole('button', { name: 'Propose the product' }),
  });
  await form.getByLabel('Brand', { exact: true }).fill(BRAND);
  await form.getByLabel('Model or product name').fill('Glazed 600');
  await form
    .getByLabel(/^Photos of the product/)
    .setInputFiles({ name: 'tile.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.getByText('tile.png: uploaded')).toBeVisible();
  await expect(form.getByText('1 of up to 8 uploaded')).toBeVisible();
  await noSeriousViolations(page);
  await act(page, 'Propose the product', 'proposal_sent');

  const row = page.getByRole('row', { name: new RegExp(BRAND) });
  await expect(row).toContainText('With us');
  await expect(row).toContainText('1 photo');
  await noSeriousViolations(page);
});
