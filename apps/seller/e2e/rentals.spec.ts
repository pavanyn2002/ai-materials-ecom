// Machines for hire in Seller Hub (docs/design/equipment-rental.md §3, §4; TX-06 screens): a new
// seller, switched on for hire by Ops, adds an excavator as a draft and lists it; a renter asks for
// it (through the API, as the web's customer area does); the owner confirms, records the handover
// with a photo, then the return with a photo and no claim, and the hire is settled. Axe finds no
// serious violations on the pages.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  coreApi,
  customerToken,
  identityApi,
  noSeriousViolations,
  PNG,
  sessionOf,
  signUp,
  staffToken,
} from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const TITLE = `E2E Backhoe ${RUN}`;

/** Submits a server action and waits for its notice (and no error) in the URL. */
async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** A whole hour `days` from now, as an instant. */
const hourIn = (days: number) => {
  const at = new Date(Date.now() + days * 86_400_000);
  at.setUTCMinutes(0, 0, 0);
  return at.toISOString();
};

/** Adds a proof photo to the picker named `label` and waits for it to upload. */
async function addPhoto(page: Page, label: RegExp) {
  await page
    .getByLabel(label)
    .setInputFiles({ name: 'machine.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('machine.png: uploaded')).toBeVisible();
}

test('an owner lists a machine, confirms a hire, hands it over and takes it back @materials', async ({
  page,
}) => {
  await signUp(page, `seller-hire-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Hire ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  const orgId = (await identityApi(await sessionOf(page)).GET('/v1/me')).data!.activeOrgId!;
  const staff = await staffToken();
  const on = await coreApi(staff).POST('/admin/settings/{key}/values', {
    params: { path: { key: 'rentals.hire.enabled' } },
    body: { value: true, scope: `party:${orgId}`, note: 'E2E: this seller hires out machines' },
  });
  expect(on.data?.status, JSON.stringify(on.error)).toBe('active');

  // The machine: a draft first, listed once its rates are right.
  await page.goto('/rentals');
  await expect(page.getByRole('heading', { name: 'Machines for hire' })).toBeVisible();
  await noSeriousViolations(page);
  await page.getByRole('link', { name: 'Add a machine' }).click();
  const form = page.locator('[data-slot="machine-form"]');
  await form.getByLabel('Kind of machine').selectOption('excavator');
  await form.getByLabel('Name renters see').fill(TITLE);
  // Exact: "The operator a day, ₹" holds "a day" too.
  await form.getByLabel('A day', { exact: true }).fill('6000');
  // No deposit: the confirmation makes the hire confirmed at once.
  await form.getByLabel('Deposit a unit').fill('0');
  await act(page, 'Save as a draft', 'machine_added');
  await expect(page.getByText('Draft, not listed')).toBeVisible();
  await act(page, 'List for hire', 'machine_listed');
  const machineId = /\/rentals\/machines\/(rqe_\w+)/.exec(page.url())![1]!;

  // A renter asks for it for two days.
  const renter = await customerToken(`renter-hire-${RUN.toLowerCase()}@example.com`);
  const asked = await coreApi(renter).POST('/v1/rentals/equipment/{id}/bookings', {
    params: { path: { id: machineId } },
    headers: { 'idempotency-key': randomUUID() },
    body: {
      unit: 'day',
      startsAt: hourIn(2),
      endsAt: hourIn(4),
      quantity: 1,
      withOperator: false,
      handoverMode: 'pickup',
      note: 'Foundation digging',
    },
  });
  expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);

  await page.goto('/rentals');
  await page.locator('[data-slot="rental-booking"]').getByRole('link', { name: TITLE }).click();
  await expect(page.getByText('Foundation digging')).toBeVisible();
  await noSeriousViolations(page);
  await act(page, 'Confirm the booking', 'booking_confirmed');
  await expect(page.getByText('Confirmed: hand it over')).toBeVisible();

  await addPhoto(page, /^Photos as it goes out/);
  await act(page, 'Record the handover', 'handed_over');
  await expect(page.getByText('On hire', { exact: true })).toBeVisible();

  await page.getByLabel('Hour meter (optional)').fill('16');
  await addPhoto(page, /^Photos as it came back/);
  await act(page, 'Record the return', 'taken_back');
  await expect(page.getByText('Settled', { exact: true })).toBeVisible();
  await noSeriousViolations(page);

  const mine = await coreApi(renter).GET('/v1/rentals/bookings/{id}', {
    params: { path: { id: asked.data!.id } },
  });
  expect(mine.data?.booking.status).toBe('settled');
  expect(mine.data?.records.map((r) => r.kind)).toEqual(['handover', 'return']);
});
