// The guide's first flow: a visitor looks round the public site before signing up. Derived from
// public-pages.spec.ts (the home page, /services, the EMI calculator), cities.spec.ts (the city
// chooser) and public-site.spec.ts (a city page's lead form, a service page in a city, the price
// estimator, with the CMS pages and the package list's cache primed as that spec primes them).
import { expect, test } from '@playwright/test';
import { cmsCookie, coreApi, EDITION, ensurePublished, staffToken } from '../stack';
import { guide, WEB } from './guide-kit';

/** The smoke suite's quick-job package: a 2-hour tile repair in Bengaluru, ₹1,062. */
const QUICK_JOB = 'smoke-tile-repair';
/** The package lists' cache (five minutes, served stale while it refreshes), plus a margin. */
const PRIME_TIMEOUT_MS = 150_000;
/** A mobile number nobody else in the CRM has, so the lead is this run's. */
const freshPhone = () => `9${String(Date.now()).slice(-9)}`;
/** The services, the city pages and the estimator are Projects' (editions.md §7). */
const HAS_PROJECTS = EDITION !== 'materials';

test('discover the platform: services, cities, prices and the EMI calculator', async ({ page }) => {
  test.setTimeout(300_000);
  const shot = guide(page, 'discover-the-platform');

  // The pages the public site composes: Bengaluru, served, and a tiling service page.
  const cookie = await cmsCookie();
  await ensurePublished(cookie, 'cities', {
    slug: 'bengaluru',
    name: 'Bengaluru',
    state: 'Karnataka',
    served: true,
  });
  if (HAS_PROJECTS) {
    await ensurePublished(cookie, 'service-pages', {
      slug: 'floor-tiling',
      title: 'Floor tiling',
      serviceCode: 'tiling',
      summary: 'Vitrified, ceramic and stone floors laid level, by background-checked tilers.',
      faqs: [
        {
          question: 'How long does a 100 sq ft floor take?',
          answer: 'Two to three days, including the time the adhesive needs to set.',
        },
      ],
    });
    await expect(async () => {
      expect(await (await fetch(`${WEB}/estimate`)).text()).toContain('Tile repair');
    }).toPass({ timeout: PRIME_TIMEOUT_MS, intervals: [2_000, 5_000] });
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (HAS_PROJECTS) {
    await expect(page.getByRole('heading', { name: 'How the money works' })).toBeVisible();
  }
  await shot(
    'Start on the home page',
    'The home page shows what the platform does: find a checked professional, shop for materials and keep your money safe until each stage is done. Search for a service or pick one of the main paths.',
  );

  if (HAS_PROJECTS) {
    await page.goto('/services');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The work we take on');
    await shot(
      'Browse the services',
      'Every kind of work the platform takes on, grouped by trade. Open a service to read how the work is done and what it costs.',
      { fullPage: true },
    );
  }

  await page.goto('/cities');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Choose your city');
  const now = page.getByRole('region', { name: 'Where we work' });
  await expect(now.getByRole('heading', { name: 'Bengaluru' })).toBeVisible();
  await shot(
    'Choose your city',
    'Pick the city you live in, so prices, professionals and delivery are the ones that apply to you. Cities coming soon are listed too.',
    { fullPage: true },
  );

  if (HAS_PROJECTS) {
    await page.goto('/bengaluru');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Home improvement in Bengaluru',
    );
    const phone = freshPhone();
    const form = page.locator('#lead');
    await form.getByLabel('Your name').fill('Meera Iyer');
    await form.getByLabel('Mobile number').fill(phone);
    await form.getByLabel('The work').selectOption('tiling');
    await form.getByLabel('PIN code (optional)').fill('560038');
    await form.getByLabel(/may call or WhatsApp me/).check();
    await form.getByRole('button', { name: 'Ask us to call' }).click();
    await expect(page).toHaveURL(/[?&]lead=sent/);
    const sent = page.getByRole('status').filter({ hasText: 'within 15 minutes' });
    await expect(sent).toBeVisible();
    await shot(
      'Ask for a call back',
      'On your city’s page, leave your name, number and the work you need. The form confirms it is received, and someone calls you back within 15 minutes.',
      { target: form },
    );

    // The lead closed again, so the CRM's inbox stays clear for the next run (public-site.spec.ts).
    const ops = coreApi(await staffToken());
    await expect(async () => {
      const { data } = await ops.GET('/admin/crm/leads', { params: { query: { status: 'new' } } });
      const lead = data?.leads.find((l) => l.phone === `+91${phone}`);
      expect(lead).toBeTruthy();
      await ops.POST('/admin/crm/leads/{id}/status', {
        params: { path: { id: lead!.id } },
        body: { status: 'junk', reason: 'Guide capture lead' },
      });
    }).toPass({ timeout: 30_000 });

    await page.goto('/bengaluru/floor-tiling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Floor tiling in Bengaluru');
    await expect(page.locator('#lead select[name="serviceCode"]')).toHaveValue('tiling');
    await shot(
      'Read about a service in your city',
      'A service page explains the work, answers common questions and shows fixed prices where there are some. The call-back form below already has the service chosen.',
      { fullPage: true },
    );

    await page.goto('/estimate');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What home work costs');
    await page.locator('#estimate').getByLabel('The work').selectOption(QUICK_JOB);
    await page.getByRole('button', { name: 'Show the price' }).click();
    await expect(page.locator('[data-slot="estimate-amount"]')).toHaveText('₹1,062');
    await page.getByText('What the price is made of').click();
    await expect(page.getByText('₹162 GST at 18%')).toBeVisible();
    await shot(
      'See what the work costs',
      'Choose a job to see its fixed price in your city, tax included. Open “What the price is made of” to see the labour, materials and tax behind it.',
      { target: page.locator('#estimate') },
    );
  }

  await page.goto('/calculator');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('EMI calculator');
  await page.getByLabel('Amount in rupees').fill('50000');
  await page.getByRole('button', { name: 'Show the plans' }).click();
  await expect(page).toHaveURL(/\/calculator\?amount=50000$/);
  await expect(page.getByRole('heading', { name: 'Plans for ₹50,000' })).toBeVisible();
  await expect(
    page.getByRole('table').or(page.getByText(/No plan is offered for ₹50,000/)),
  ).toBeVisible();
  await shot(
    'Work out monthly payments',
    'Enter an amount to see the monthly payment plans banks offer for it, so you know what a bigger job would cost each month.',
    { fullPage: true },
  );
});
