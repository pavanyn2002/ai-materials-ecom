// FS-01's exception workspace (docs/design/supplier-fulfilment.md F7 to F10, TD-09;
// ops-order-operations.md): Ops find a failed delivery's exception in the queue by its filters,
// open it, take it, answer it with the next step and resolve it with the evidence, each through
// the page and its dialogs; the order's page links to the workspace and shows its handovers panel.
// Every page passes axe. The order is set up through the APIs (market.ts): a customer buys and
// pays on the mock page, Ops accept for the seller and the mock carrier reports the failed
// attempt; Commerce's sweep opens the exception.
import { expect, test } from '@playwright/test';
import { acceptForSeller, carrier, eventually, paidOrder, productOnSale } from './market';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

const run = Date.now();

test('Ops take, answer and resolve an order exception in the workspace @materials', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const staff = await staffSession(page);
  const { variantId, offerId } = await productOnSale(staff, {
    sku: `E2E-OEX-${run}`,
    slug: `e2e-oex-tile-${run}`,
    title: `Exception spec tile ${run}`,
  });
  const { orderId } = await paidOrder(page, staff, {
    email: `ops-oex-${run}@example.com`,
    variantId,
    offerId,
    quantity: 2,
  });
  const shipmentId = await acceptForSeller(staff, orderId);
  await carrier(staff, shipmentId, ['picked_up', 'out_for_delivery', 'failed']);
  // F7: the sweep stores the failed delivery as an exception with nobody owning it.
  await eventually(
    'the failed delivery’s exception',
    async () => {
      const { data } = await coreApi(staff).GET('/admin/order-exceptions', {
        params: { query: { orderId, kind: 'delivery_failed', status: 'open' } },
      });
      return data?.exceptions[0]?.id;
    },
    120,
  );

  // The queue, filtered to failed deliveries nobody owns yet.
  await page.goto('/marketplace/exceptions');
  await expect(page.getByRole('heading', { level: 1, name: 'Order exceptions' })).toBeVisible();
  await page.getByLabel('Owner').selectOption({ label: 'Nobody’s yet' });
  await page.getByLabel('Kind').selectOption({ label: 'Delivery failed' });
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/owner=unassigned/);
  const row = page.getByRole('row').filter({ hasText: orderId });
  await expect(row).toBeVisible();
  await expect(row.getByText('Nobody yet')).toBeVisible();
  await noSeriousViolations(page);
  await row.getByRole('link', { name: 'Delivery failed' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Delivery failed' })).toBeVisible();
  await expect(page.getByText('Site locked, nobody answered').first()).toBeVisible();
  await noSeriousViolations(page);

  // F8: take it.
  await page.getByRole('button', { name: 'Take it', exact: true }).click();
  await expect(page.getByText('The exception is yours now.')).toBeVisible();

  // F8: answer it with the next step, in its dialog.
  await page.getByRole('link', { name: 'Answer', exact: true }).click();
  const answer = page.getByRole('dialog', { name: 'Answer it' });
  await expect(answer).toBeVisible();
  await noSeriousViolations(page);
  await answer.getByLabel('Next step').selectOption({ label: 'Arrange a redelivery' });
  await answer
    .getByLabel('Note (who you called, what was agreed)')
    .fill('Called Kiran: the site opens at 10; the carrier tries again tomorrow.');
  await answer.getByRole('button', { name: 'Save the answer' }).click();
  await expect(page.getByText('Your answer is recorded with its next step.')).toBeVisible();
  await expect(page.getByText('Answered: next, arrange a redelivery.')).toBeVisible();

  // F9: resolve it with the evidence, in its dialog.
  await page.getByRole('link', { name: 'Resolve', exact: true }).click();
  const resolve = page.getByRole('dialog', { name: 'Resolve it' });
  await resolve.getByLabel('How it was resolved').selectOption({ label: 'Redelivery arranged' });
  await resolve
    .getByLabel('Evidence (what closed it)')
    .fill('The carrier rebooked the delivery for tomorrow at 10.');
  await resolve.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.getByText('Exception resolved.')).toBeVisible();
  await expect(page.getByText('Resolved: redelivery arranged.')).toBeVisible();
  const done = await coreApi(staff).GET('/admin/order-exceptions', {
    // The list shows open exceptions unless asked for resolved ones.
    params: { query: { orderId, kind: 'delivery_failed', status: 'resolved' } },
  });
  expect(done.data?.exceptions.some((e) => e.resolution === 'redelivery_arranged')).toBe(true);

  // The order's page links each exception to the workspace and shows its handovers.
  await page.goto(`/marketplace/orders/${orderId}`);
  await expect(page.getByRole('heading', { name: 'Handovers' })).toBeVisible();
  await expect(page.getByText('No handover recorded yet.')).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Work it in the exception workspace' }).first(),
  ).toBeVisible();
  await noSeriousViolations(page);
});
