// The guide's first Seller Hub flow: a supplier signs up with a code, gives its business details
// (checked at the source), adds a pickup address, asks for a category and sends the application,
// accepts the invoicing authority, opens its payout account once approved and is ready to sell;
// then proposes a product the catalogue lacks, filled in from a photo by AI. From seller.spec.ts
// (sign-up to ready to sell, with stack.ts's signUp) and listing-extraction.spec.ts (the photo).
import { guideTexture } from '@brand/site-ui/e2e';
import { expect, test } from '@playwright/test';
import {
  aggregator,
  codeFor,
  coreApi,
  eventually,
  identityApi,
  mailMark,
  paymentsService,
  sessionOf,
  staffToken,
} from '../stack';
import { act, COLLECTION, exact, guide } from './guide-kit';

const RUN = Date.now().toString(36).toUpperCase();
const CATEGORY = `${COLLECTION} vitrified tiles`;
const EMAIL = `guide-seller-${RUN.toLowerCase()}@example.com`;
const BRAND = 'Hampi Ceramics';

test('a new supplier signs up, is approved, opens its payout account and proposes a product @materials', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const staff = await staffToken();
  const step = guide(page, 'seller-get-set-up');
  // Ops' category, compared on finish and size (listing-extraction.spec.ts).
  const category = await coreApi(staff).POST('/admin/catalogue/categories', {
    body: {
      slug: `guide-vitrified-${RUN.toLowerCase()}`,
      name: CATEGORY,
      attributes: [
        {
          key: 'finish',
          label: 'Finish',
          type: 'enum',
          options: ['matt', 'glossy'],
          level: 'variant',
          required: true,
          facet: true,
        },
        { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
      ],
    } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;

  // Sign up with a code.
  await page.goto('/sign-in');
  await expect(
    page.getByRole('heading', { name: 'Your catalogue, stock and orders' }),
  ).toBeVisible();
  await page.getByLabel('Email address or mobile number').fill(EMAIL);
  await step(
    'Sign in with your email or mobile',
    'Type the email address or mobile number you work with and ask for a code. There is no password to remember.',
  );
  const seen = await mailMark(EMAIL);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(EMAIL, seen));
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Set up your business' })).toBeVisible();
  await page.getByLabel('Business name').fill('Srinivasa Tile Traders');
  await step(
    'Name your business',
    'After entering the code you received, give the name buyers will know you by.',
  );
  await act(page, 'Set up the business', 'org_created');
  await expect(page.getByRole('heading', { name: 'Onboarding' })).toBeVisible();

  // Business details, checked at the source.
  await page
    .getByLabel('Legal name (as on your PAN)')
    .fill('Srinivasa Tile Traders Private Limited');
  await page.getByLabel('Business type').selectOption('private_limited');
  await page.getByLabel('PAN', { exact: true }).fill('AABCE1234F');
  await page.getByLabel('GSTIN').fill('29AABCE1234F1Z5');
  await page.getByLabel('Building and street').fill('22 Hosur Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560068');
  await step(
    'Give your business details',
    'Onboarding starts with your legal name, business type, PAN, GSTIN and registered address.',
    { target: page.getByRole('region', { name: 'Business details', exact: true }) },
  );
  await act(page, 'Save and check PAN and GST', 'application_saved');
  await expect(
    page.getByText('PAN ending 234F verified, GSTIN 29AABCE1234F1Z5 active.'),
  ).toBeVisible();
  await step(
    'See your PAN and GSTIN checked',
    'When you save, the PAN and GSTIN are checked at the source and the result is shown at once.',
  );

  // A pickup address with who hands goods to the carrier.
  await page.goto('/locations');
  await expect(page.getByText('No pickup address yet')).toBeVisible();
  await page.getByRole('textbox', { name: /^Code/ }).fill('BLR-1');
  await page.getByLabel('Name', { exact: true }).fill('Hosur Road warehouse');
  await page.getByLabel('Building and street').fill('22 Hosur Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560068');
  await page.getByLabel('Who hands goods to the carrier').fill('Ravi Kumar');
  await page.getByLabel('Their mobile number').fill('9876543210');
  await act(page, 'Add the address', 'location_added');
  await expect(page.getByText('Pickup: Ravi Kumar, 9876543210')).toBeVisible();
  await step(
    'Add a pickup address',
    'Add each warehouse or shop the carrier collects from, with a short code and the person who hands the goods over.',
  );

  // Ask for the category.
  await page.goto('/categories');
  const row = page.getByRole('row', { name: new RegExp(exact(CATEGORY)) });
  await row.getByText(`Ask for ${CATEGORY}`).click();
  await row.getByLabel('What you stock (optional)').fill('Glazed vitrified floor tiles.');
  await act(page, `Ask to sell in ${CATEGORY}`, 'category_requested');
  await expect(row).toContainText('Asked: with us');
  await step(
    'Ask to sell in a category',
    'Choose the categories you sell in and say what you stock. Our team approves each one.',
  );

  // The application, then the invoicing authority and the turnover band.
  await page.goto('/onboarding');
  await act(page, 'Send the application', 'application_submitted');
  await page.goto('/onboarding');
  const authority = page.getByTestId('invoicing-authority');
  await authority.getByLabel(/I have read this authority and accept it/).check();
  await act(page, 'Accept the authority', 'authority_accepted');
  await expect(page.getByTestId('invoicing-authority')).toHaveAttribute('data-status', 'current');
  await page
    .getByLabel('Highest aggregate turnover in any financial year since 2017-18')
    .selectOption('upto_5cr');
  await act(page, 'Save the turnover band', 'band_declared');
  await expect(page.getByText('your invoices need no IRN')).toBeVisible();
  await step(
    'Send the application and accept the invoicing authority',
    'Send the application for review. Accept the written authority for tax invoices to be issued in your name, and declare your turnover band.',
    { target: page.getByTestId('invoicing-authority') },
  );

  // Ops approve; the payout account; ready to sell.
  const token = await sessionOf(page);
  const orgId = (await identityApi(token).GET('/v1/me')).data!.activeOrgId!;
  const approved = await coreApi(staff).POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId } },
    body: { decision: 'approve', note: 'Guide: GST registration and references checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  const allowed = await coreApi(staff).POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'Guide: the range fits the category.' },
    },
  );
  expect(allowed.data?.status, JSON.stringify(allowed.error)).toBe('approved');
  await page.goto('/onboarding');
  await expect(page.getByRole('heading', { name: 'Payout account' })).toBeVisible();
  await page
    .getByLabel('Email for payout notices')
    .fill(`accounts-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Account number').fill('000123456789');
  await page.getByLabel('IFSC').fill('HDFC0001234');
  await step(
    'Open your payout account',
    'Once our team approves you, add the bank account your payouts go to. The bank verifies it before the first payout.',
    { target: page.getByRole('region', { name: 'Payout account', exact: true }) },
  );
  await act(page, 'Open the payout account', 'payout_opened');
  const payments = await paymentsService();
  const account = await payments.GET('/v1/sub-merchants/{partyRef}', {
    params: { path: { partyRef: orgId } },
  });
  expect(account.data, JSON.stringify(account.error)).toBeTruthy();
  if (account.data!.status !== 'activated') {
    await aggregator({
      type: 'submerchant.updated',
      providerAccountRef: account.data!.providerAccountRef,
      status: 'activated',
    });
  }
  const standing = page.getByRole('region', { name: 'Where you stand' });
  await eventually('ready to sell', async () => {
    await page.goto('/onboarding');
    const ready = standing.getByRole('heading', { name: 'Ready to sell' });
    return (await ready.count()) > 0 ? true : undefined;
  });
  await expect(standing).toContainText('Ships orders');
  await expect(standing).toContainText(CATEGORY);
  await step(
    'You are ready to sell',
    'Where you stand sums it up: approved, an address that ships orders, your categories and an active payout account.',
    { target: standing },
  );

  // A product the catalogue lacks, filled in from a photo.
  await page.goto('/listings/proposals');
  await page.getByRole('link', { name: 'Fill in from a brochure' }).click();
  await expect(page.getByRole('heading', { name: 'Fill in from a brochure' })).toBeVisible();
  await page.getByLabel('Category').selectOption({ label: CATEGORY });
  await page
    .getByLabel(/^Photos of the product/)
    .setInputFiles({ name: 'tile.png', mimeType: 'image/png', buffer: guideTexture() });
  await expect(page.getByText('tile.png: uploaded')).toBeVisible();
  await expect(async () => {
    await page.getByRole('button', { name: 'Suggest the details' }).click();
    await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible({ timeout: 4_000 });
  }).toPass({ intervals: [2_000, 4_000, 8_000], timeout: 90_000 });
  await expect(page.getByText('Drafted by AI.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Finish')).toHaveValue('matt');
  await page.getByLabel('Brand').fill(BRAND);
  await page.getByLabel('Finish').selectOption('glossy');
  await step(
    'Propose a product from a photo',
    'If the catalogue lacks a product, add a photo or brochure page and ask for its details. The AI suggestion is labelled; correct anything before you propose it.',
  );
  await page.getByRole('button', { name: 'Propose the product' }).click();
  await expect(page).toHaveURL(/[?&]notice=proposal_sent/);
  await expect(page.getByRole('row', { name: new RegExp(BRAND) }).first()).toContainText('With us');
  // The list sits under the proposal form.
  await step(
    'Track your proposals',
    'Your proposals are listed with where they stand. Our catalogue team adds accepted ones, and you can then list them.',
    { target: page.getByRole('table', { name: 'Your product proposals, newest first' }) },
  );
});
