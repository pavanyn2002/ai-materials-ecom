// The guide's money flow for Finance: the escrow bank statement imported and reconciled, a
// reconciliation break cleared, a manual entry that another person must approve, the invoice
// discounting requests, a commission change previewed before it is added, and a shortfall credit a
// seller refused, decided by Ops. Derived from escrow.spec.ts, finance.spec.ts, invoice-
// discounting.spec.ts, previews.spec.ts and order-returns.spec.ts (its order set up through the
// APIs as there: paid, accepted, delivered, the buyer counts one box short and the seller refuses
// the credit). The commission rule's scope is a party of its own, so nothing real is re-priced.
//
// In every edition (docs/design/editions.md §7), each with the steps its product's page keeps
// under their own numbers: Combined all ten; Projects 1 to 5, 7 and 8 (invoice discounting and the
// shop's orders are Materials'); Materials 6, 9 and 10 (the escrow bank is Projects', and its page
// leaves the books and the commission change to the operator guide), with 4 and 5 captured as well
// for that operator guide and the product overview, which show step 5's approval.
import { randomUUID } from 'node:crypto';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { acceptForSeller, carrier, eventually, paidOrder, smokeSeller } from '../market';
import { coreApi, openAmountMismatch, signIn, staffSession } from '../support';
import { guide, notice, productOnSale, unitOfRun } from './guide-kit';

const shot = guide('money');
const run = unitOfRun();
const EDITION = specEdition(process.env);
/**
 * Steps 1 to 3, 7 and 8. The escrow bank (1, 2) is Projects'. Reconciliation and commission (3, 7,
 * 8) are the shared base's and would open in Materials too, but nothing in its guide shows them,
 * so its run takes none of them. The manual entry (4, 5) is taken in every edition.
 */
const SHOWS_BOOKS = EDITION !== 'materials';
/** Steps 6, 9 and 10: invoice discounting and the shop's orders are Materials'. */
const HAS_SHOP = EDITION !== 'projects';
/** What a commission change's preview lists: each product's open documents (preview-money.ts). */
const PREVIEWED = [
  ...(HAS_SHOP ? ['Checkouts waiting for payment'] : []),
  'Quotes in review or sent, not accepted',
  'Releases still to come',
  'Contracts drawn up',
];
/** A lender advances on a delivered invoice (Materials) and on a milestone (Projects). */
const ADVANCED_AGAINST =
  EDITION === 'combined' ? 'a delivered invoice or a milestone' : 'a delivered invoice';
/** The documents a commission change reaches, as step 8 names them. */
const REACHES = HAS_SHOP ? 'checkouts, quotes and releases' : 'quotes and releases';

const modulesOf = (page: Page): Locator => page.getByRole('navigation', { name: 'Ops modules' });

/** A paid order of three boxes, delivered, whose buyer counted one and asked a credit the seller refused. */
async function refusedShortfall(page: Page, staff: string) {
  const { variantId, offerId } = await productOnSale(staff, {
    sku: `KVR-SLT-${run}`,
    slug: `kaveri-slate-grey-${run}`,
    title: 'Slate grey wall tile, 300 x 600 mm',
    brand: 'Kaveri Ceramics',
    description: 'Glazed ceramic wall tile, eight to a box.',
  });
  const { orderId, checkoutId, customer } = await paidOrder(page, staff, {
    email: `farah.khan.${run}@example.com`,
    variantId,
    offerId,
    quantity: 3,
  });
  const shipmentId = await acceptForSeller(staff, orderId);
  await carrier(staff, shipmentId, ['picked_up', 'in_transit', 'out_for_delivery', 'delivered']);
  await eventually('the order delivered', async () => {
    const { data } = await coreApi(staff).GET('/admin/seller-orders/{id}', {
      params: { path: { id: orderId } },
    });
    return data?.status === 'delivered' ? true : undefined;
  });
  const receipt = await coreApi(customer.token).POST(
    '/v1/checkouts/{id}/orders/{orderId}/receipts',
    {
      params: { path: { id: checkoutId, orderId }, header: { 'idempotency-key': randomUUID() } },
      body: {
        receivedAt: new Date().toISOString(),
        lines: [{ lineNo: 1, counted: 1, accepted: 1, damaged: 0, rejected: 0, held: 0 }],
      } as never,
    },
  );
  expect(receipt.data, JSON.stringify(receipt.error)).toBeTruthy();
  const asked = await coreApi(customer.token).POST(
    '/v1/checkouts/{id}/orders/{orderId}/shortfall',
    {
      params: { path: { id: checkoutId, orderId } },
      body: {
        lines: [{ lineNo: 1, quantity: 1 }],
        description: 'Only one box of three reached the site.',
      },
    },
  );
  expect(asked.data, JSON.stringify(asked.error)).toBeTruthy();
  const credit = asked.data!.returns.at(-1)!;
  const { token, orgId } = await smokeSeller('seller@example.com', 'SMK-BLR-1');
  const refused = await coreApi(token).POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
    {
      params: { path: { orgId, id: orderId, returnId: credit.id } },
      body: { decision: 'refuse', note: 'The driver’s photos show three boxes unloaded.' },
    },
  );
  expect(refused.data, JSON.stringify(refused.error)).toBeTruthy();
  return orderId;
}

/** Steps 1 and 2: the escrow bank's statement, imported and reconciled. */
async function watchEscrow(page: Page) {
  await modulesOf(page).getByRole('link', { name: 'Bank escrow' }).click();
  await expect(page.getByRole('heading', { name: 'Bank escrow', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Escrow project accounts' })).toBeVisible();
  await shot(
    page,
    1,
    'Watch the escrow accounts',
    'Large projects’ money is held at the escrow bank, each in its own account, until each milestone is released. Each such project gets a row here with what was deposited, paid out and held, checked against the books. A new platform has none yet, as here.',
  );
  const form = page.getByRole('form', { name: 'Import an escrow bank statement' });
  await form.getByRole('button', { name: 'Import statement' }).click();
  await expect(notice(page, 'Escrow bank statement imported')).toBeVisible();
  await expect(
    page.getByRole('table', { name: 'Escrow bank statements' }).getByRole('row').nth(1),
  ).toContainText('Reconciled');
  await shot(
    page,
    2,
    'Import the bank statement',
    'Import the bank’s statement for the day. It is matched against the books, and any difference is shown as a break to explain.',
  );
}

/** Step 3: a reconciliation break (openAmountMismatch's), explained and cleared. */
async function clearABreak(page: Page) {
  await page.goto('/queues/reconciliation');
  await expect(page.getByRole('heading', { name: 'Latest runs' })).toBeVisible();
  const preview = page.getByLabel('Selected item');
  await expect(preview.getByLabel('Explanation')).toBeVisible();
  await preview.getByLabel('Explanation').fill('Customer paid short; Support agreed the balance.');
  await shot(
    page,
    3,
    'Explain a reconciliation break',
    'When a payment and the books disagree, the break waits here, oldest first. Move with the j and k keys, write what happened and clear it; the explanation is audited.',
  );
  await preview.getByRole('button', { name: 'Clear break' }).click();
  await expect(notice(page, 'Break cleared')).toBeVisible();
}

/** Steps 4 and 5: a manual entry, which must balance, and which someone else approves. */
async function proposeAnEntry(page: Page) {
  // Unique on a retry too, so the approvals row is this attempt's: a voucher number of the run.
  const description = `Bank charges for October, Koramangala branch, voucher ${run}`;
  await page.goto('/finance/entries');
  await expect(page.getByRole('heading', { name: 'Propose an entry' })).toBeVisible();
  const entry = page.locator('#propose');
  await entry.getByLabel('Kind').selectOption('adjustment');
  await entry.getByLabel('Description').fill(description);
  await entry.getByLabel('Line 1 account').selectOption('pa_fees_expense');
  await entry.getByLabel('Line 1 debit').fill('10');
  await entry.getByLabel('Line 2 account').selectOption('platform_bank');
  await entry.getByLabel('Line 2 credit').fill('10');
  await shot(
    page,
    4,
    'Propose a manual entry',
    'A manual entry corrects the books by hand. Its debits and credits must add up to the same amount, or it is refused.',
    { target: entry },
  );
  await entry.getByRole('button', { name: 'Propose entry' }).click();
  await expect(notice(page, 'Entry proposed')).toBeVisible();
  await page.getByRole('link', { name: 'Approvals', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await page.getByRole('row').filter({ hasText: description }).click();
  const selected = page.getByLabel('Selected item');
  await expect(selected).toContainText(description);
  await expect(selected).toContainText('Waiting for another person');
  await expect(selected.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await shot(
    page,
    5,
    'Another person approves it',
    'The person who proposed an entry can never approve it. It waits here for a second member of Finance.',
  );
}

/** Step 6: invoice discounting, every business's requests for an advance. */
async function followDiscounting(page: Page) {
  await modulesOf(page).getByRole('link', { name: 'Invoice discounting' }).click();
  await expect(page.getByRole('heading', { name: 'Invoice discounting', level: 1 })).toBeVisible();
  await expect(
    page.locator('#across').getByRole('heading', { name: 'Every business’s requests' }),
  ).toBeVisible();
  await shot(
    page,
    6,
    'Follow invoice discounting',
    `Suppliers can ask a partner lender for an advance against ${ADVANCED_AGAINST}. Each request lands here, to read by state and by what is offered; type a business’s ID to see the consents it gave too. No request has been made on this platform yet.`,
  );
}

/** Steps 7 and 8: a commission change, previewed before it is added. */
async function changeCommission(page: Page) {
  const party = `party:org_preview_${run}`;
  await modulesOf(page).getByRole('link', { name: 'Fees and commission' }).click();
  await page.locator('#rules').getByRole('link', { name: 'Add a commission or fee' }).click();
  const rules = page.getByRole('dialog', { name: 'New commission or platform fee version' });
  await rules.getByLabel('Scope').fill(party);
  await rules.getByLabel('Percentage').fill('2.5');
  await shot(
    page,
    7,
    'Draw up a commission change',
    'Commission and platform fees change by adding a new version. Say who it applies to and the rate, then preview it.',
    { target: rules },
  );
  await rules.getByRole('button', { name: 'Preview this version' }).click();
  await expect(page).toHaveURL(/\/settings\/previews\/cpv_[0-9A-Z]{26}\?/);
  await expect(page.getByRole('heading', { name: 'Preview', level: 1 })).toBeVisible();
  for (const name of PREVIEWED) {
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
  }
  await shot(
    page,
    8,
    'Preview what it would change',
    `The preview shows which ${REACHES} the change would reach. Contracts already drawn up keep the price they were made with.`,
    { fullPage: true },
  );
  await page.getByRole('button', { name: /^Add this rule/ }).click();
  await expect(page).toHaveURL(/\/admin\/pricing\?notice=rule_added/);
  await expect(notice(page, 'New version added.')).toBeVisible();
  await expect(page.locator('#rules').getByText(party)).toBeVisible();
}

/** Steps 9 and 10: a shortfall credit the seller refused, which Ops decide. */
async function decideARefusedCredit(page: Page) {
  const staff = await staffSession(page);
  const orderId = await refusedShortfall(page, staff);
  await page.goto(`/marketplace/orders/${orderId}`);
  const returns = page.locator('#returns');
  await expect(returns.getByText('Refused by the supplier: Ops decide')).toBeVisible();
  await expect(returns.getByText('The driver’s photos show three boxes unloaded.')).toBeVisible();
  await returns
    .getByLabel('Why (the buyer and the supplier may be told)')
    .fill('The buyer’s receipt was signed for one box; the photos show the truck, not the site.');
  await shot(
    page,
    9,
    'Decide a credit the seller refused',
    'When a buyer reports missing goods and the seller refuses the credit, Ops decide. Read both sides, write why, and authorise or decline it.',
    { target: returns },
  );
  await returns.getByRole('button', { name: 'Authorise the return' }).click();
  await expect(page.getByText('Return authorised.')).toBeVisible();
  await shot(
    page,
    10,
    'The credit is authorised',
    'The buyer’s credit goes ahead and both sides can be told why. The order keeps a record of the decision.',
    { target: returns },
  );
}

test('guide: reconcile, approve and decide the money', async ({ page }) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The break step 3 clears, made before signing in.
  if (SHOWS_BOOKS) await openAmountMismatch();
  await signIn(page);

  if (SHOWS_BOOKS) {
    await watchEscrow(page);
    await clearABreak(page);
  }
  await proposeAnEntry(page);
  if (HAS_SHOP) await followDiscounting(page);
  if (SHOWS_BOOKS) await changeCommission(page);
  if (HAS_SHOP) await decideARefusedCredit(page);
});
