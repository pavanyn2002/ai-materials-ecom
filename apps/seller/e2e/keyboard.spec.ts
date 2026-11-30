// TF-UI-50 (PRODUCT_PLAN.md §4, Phase F0-UI): the keyboard walk on Seller Hub's main pages,
// as the smoke run's onboarded seller: a skip link first, then focus that moves through the sidebar
// and the work, is never covered by the header and always shows. Seller Hub has no screen in the
// gallery.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { keyboardAudit } from '@brand/site-ui/e2e';
import { expect, test } from '@playwright/test';
import { customerToken, identityApi } from './stack';

const SELLER = process.env.SELLER_URL ?? 'http://localhost:3002';
const EMAIL = 'seller@example.com';

/**
 * The smoke seller's session, kept where web's suite keeps it (`.local/e2e-sessions/`) and reused
 * while Identity still knows it: the smoke run and web's suite spend this contact's codes too
 * (five in 15 minutes).
 */
async function sellerSession(): Promise<string> {
  const dir = new URL('../../../.local/e2e-sessions/', import.meta.url);
  const cache = new URL(`${EMAIL}.txt`, dir);
  const saved = existsSync(cache) ? readFileSync(cache, 'utf8').trim() : '';
  if (saved && (await identityApi(saved).GET('/v1/me')).data) return saved;
  const token = await customerToken(EMAIL);
  mkdirSync(dir, { recursive: true });
  writeFileSync(cache, token);
  return token;
}

for (const path of ['/', '/orders', '/offers', '/payouts', '/integrations/api-keys']) {
  test(`the keyboard reaches every part of Seller Hub’s ${path} @materials`, async ({ page }) => {
    const token = await sellerSession();
    await page
      .context()
      .addCookies([
        { name: 'seller_session', value: token, url: SELLER, httpOnly: true, sameSite: 'Lax' },
      ]);
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    const { problems, visited } = await keyboardAudit(page);
    expect(problems, `keyboard on ${path}; focus went ${visited.join(' → ')}`).toEqual([]);
  });
}
