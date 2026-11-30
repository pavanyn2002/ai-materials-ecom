// The guide's machine hire flow in Seller Hub: a new business, switched on for hire by Ops, adds an
// excavator as a draft and lists it; a renter asks for it; the owner confirms, records the handover
// with a photo, then the return, and the hire is settled. From rentals.spec.ts.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { coreApi, customerToken, identityApi, PNG, sessionOf, signUp, staffToken } from '../stack';
import { act, guide } from './guide-kit';

const RUN = Date.now().toString(36).toUpperCase();
// The owner's own machine list and booking page find it: the name needs no run code.
const TITLE = 'JCB 3DX backhoe loader';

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
  test.setTimeout(300_000);
  const step = guide(page, 'seller-hire-out-machines');
  await signUp(page, `guide-hire-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill('Basavaraj Earthmovers');
  await act(page, 'Set up the business', 'org_created');
  const orgId = (await identityApi(await sessionOf(page)).GET('/v1/me')).data!.activeOrgId!;
  const staff = await staffToken();
  const on = await coreApi(staff).POST('/admin/settings/{key}/values', {
    params: { path: { key: 'rentals.hire.enabled' } },
    body: { value: true, scope: `party:${orgId}`, note: 'Guide: this seller hires out machines' },
  });
  expect(on.data?.status, JSON.stringify(on.error)).toBe('active');

  // The machine: a draft first, listed once its rates are right.
  await page.goto('/rentals');
  await expect(page.getByRole('heading', { name: 'Machines for hire' })).toBeVisible();
  await step(
    'Open machines for hire',
    'If you hire out machines, this is where you list them and manage each hire, from the request to the return.',
  );
  await page.getByRole('link', { name: 'Add a machine' }).click();
  const form = page.locator('[data-slot="machine-form"]');
  await form.getByLabel('Kind of machine').selectOption('excavator');
  await form.getByLabel('Name renters see').fill(TITLE);
  await form.getByLabel('A day', { exact: true }).fill('6000');
  await form.getByLabel('Deposit a unit').fill('0');
  await step(
    'Add a machine',
    'Choose the kind of machine, the name renters see, your rates and any deposit. Say whether an operator comes with it and how it is handed over.',
    { target: form },
  );
  await act(page, 'Save as a draft', 'machine_added');
  await expect(page.getByText('Draft, not listed')).toBeVisible();
  await act(page, 'List for hire', 'machine_listed');
  const machineId = /\/rentals\/machines\/(rqe_\w+)/.exec(page.url())![1]!;
  await step(
    'List it for hire',
    'A machine is saved as a draft first. List it once the details are right, and renters can find and ask for it.',
  );

  // A renter asks for it for two days.
  const renter = await customerToken(`guide-renter-${RUN.toLowerCase()}@example.com`);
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
  await step(
    'Read a hire request',
    'A request shows the dates the renter wants and their note about the job.',
  );
  await act(page, 'Confirm the booking', 'booking_confirmed');
  await expect(page.getByText('Confirmed: hand it over')).toBeVisible();
  await addPhoto(page, /^Photos as it goes out/);
  await step(
    'Confirm it and hand it over',
    'Confirm the booking. When the renter collects the machine, add photos of it as it goes out and record the handover.',
    { target: page.getByRole('region', { name: 'Hand it over' }) },
  );
  await act(page, 'Record the handover', 'handed_over');
  await expect(page.getByText('On hire', { exact: true })).toBeVisible();

  // The return, with a photo and no claim: settled.
  await page.getByLabel('Hour meter (optional)').fill('16');
  await addPhoto(page, /^Photos as it came back/);
  await step(
    'Record the return',
    'When it comes back, note the hour meter, add photos of its condition and record the return, with a claim if anything is damaged.',
    { target: page.getByRole('region', { name: 'Take it back' }) },
  );
  await act(page, 'Record the return', 'taken_back');
  await expect(page.getByText('Settled', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Returned', exact: true })).toBeVisible();
  await step(
    'The hire is settled',
    'With no claim the hire is settled, and its record keeps both sets of photos.',
    { fullPage: true },
  );
});
