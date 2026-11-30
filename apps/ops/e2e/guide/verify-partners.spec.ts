// The guide's flow for checking the platform's professionals and sellers and acting on a legal
// order: the vendors and sellers queue and a verified party, the certification checks queue, and a
// takedown order recorded, acted on, answered and closed. Derived from network-search.spec.ts,
// certification.spec.ts and takedowns.spec.ts (the order names a review that is not there, so
// nothing real is removed).
//
// In every edition (docs/design/editions.md §7), each with the steps its product's page keeps: the
// queue lists the edition's own businesses (sellers and trade buyers in Materials, vendors in
// Projects, verified by its smoke run), and the certification checks (step 3) are Projects'.
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test } from '@playwright/test';
import { signIn } from '../support';
import { guide, unitOfRun } from './guide-kit';

const shot = guide('verify-partners');
const EDITION = specEdition(process.env);
/** {Brand} Certified's practical checks are Projects' (`growth.certification`). */
const HAS_CERTIFICATION = EDITION !== 'materials';
/**
 * How the order names the review, which the form takes as words or a link. A professional's page
 * is Projects'; without Projects the link names no page of it.
 */
const REVIEW_LINK =
  EDITION === 'materials'
    ? 'https://example.test/reviews/x'
    : 'https://example.test/pros/x#reviews';

/** A review id nobody has: removing it records "Not there" (takedowns.spec). */
const missingReview = () => {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const tail = Array.from({ length: 10 }, () => alphabet[Math.floor(Math.random() * 32)]).join('');
  return `rev_01M4T${'0'.repeat(11)}${tail}`;
};

/** Now in India time, as a `datetime-local` field takes it. */
const istNow = () => new Date(Date.now() + 330 * 60_000 - 5 * 60_000).toISOString().slice(0, 16);

test('guide: verify professionals and sellers, and act on a takedown order', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const modules = page.getByRole('navigation', { name: 'Ops modules' });

  await modules.getByRole('link', { name: 'Vendors & sellers' }).click();
  await expect(page.getByRole('heading', { name: 'Vendors & sellers', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Name, GSTIN or PAN')).toBeVisible();
  // A new platform has no application in review: the verified view shows businesses.
  await page.getByLabel('View', { exact: true }).selectOption({ label: 'Verified' });
  const open = page.getByRole('link', { name: 'Open party' });
  await expect(open.first()).toBeVisible();
  await shot(
    page,
    1,
    'Review new professionals and sellers',
    'Every business that applies to work on the platform waits here in review. Switch the view between in review, verified, suspended, rejected and drafts, or search by name, GSTIN or PAN; here, the verified ones.',
  );

  await open.first().click();
  await expect(page.getByRole('heading', { name: 'Application' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Eligibility' })).toBeVisible();
  await expect(page.getByLabel('Reason')).toBeVisible();
  // The decision beside the application, at the top of the page.
  await expect(page.getByRole('radio', { name: /^Suspend:/ })).toBeVisible();
  await shot(
    page,
    2,
    'Check an application and decide',
    'A business’s page shows its application and checks, with the PAN partly hidden, and beside them the decision: approve or reject one in review, or suspend a verified one, with a note for the record.',
  );

  if (HAS_CERTIFICATION) {
    await modules.getByRole('link', { name: 'Certification checks' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Certification checks' }),
    ).toBeVisible();
    const views = page.getByRole('navigation', { name: 'Checks by state' });
    await expect(views.getByRole('link', { name: 'Waiting' })).toBeVisible();
    await shot(
      page,
      3,
      'Run the practical checks for certification',
      'Professionals who pass a course test and name one of their jobs wait here for their practical check; none is waiting on a new platform. Record the result, and a second team member confirms it.',
    );
  }

  await modules.getByRole('link', { name: 'Takedown orders' }).click();
  await expect(page.getByRole('heading', { name: 'Takedown orders', level: 1 })).toBeVisible();
  await shot(
    page,
    4,
    'Keep the register of takedown orders',
    'Court orders and government notices asking for content to be removed are kept here, each with the deadline it must be met by. The register starts empty; record each order as it arrives.',
  );

  await page.getByRole('link', { name: 'Record an order' }).click();
  await expect(page.getByRole('heading', { name: 'Record a takedown order' })).toBeVisible();
  const reference = `WP ${unitOfRun()}/2026`;
  const ref = missingReview();
  await page.getByLabel('Kind').selectOption('court_order');
  await page.getByLabel('From', { exact: true }).fill('High Court of Karnataka');
  await page.getByLabel('Reference').fill(reference);
  await page.getByLabel('Received at (IST)').fill(istNow());
  await page.getByLabel('Name', { exact: true }).fill('Registrar (Judicial)');
  await page.getByLabel('Email or postal address').fill('registrar@court.example');
  await page.getByLabel('Content to remove').fill(`${ref} ${REVIEW_LINK}`);
  await shot(
    page,
    5,
    'Record an order as it arrived',
    'Enter who sent the order, its reference, when it was received and what content it names. The deadline starts from the time it was received.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Record the order' }).click();
  await expect(page).toHaveURL(/\/takedowns\/tdo_[0-9A-Z]{26}\?notice=takedown_recorded/);
  await expect(page.getByText('Order recorded. Its deadline runs')).toBeVisible();
  await expect(page.getByText('Content waiting')).toBeVisible();
  // The content table scrolls sideways: bring its Remove button into view.
  await page.getByRole('button', { name: `Remove ${ref}` }).scrollIntoViewIfNeeded();
  await shot(
    page,
    6,
    'Act on each piece of content',
    'The order lists every piece of content it names; scroll its table sideways to see it all. Remove each one with its button at the end of the row; the page records what was done and when.',
  );

  await page.getByRole('button', { name: `Remove ${ref}` }).click();
  await expect(page.getByText('Not there', { exact: true })).toBeVisible();
  await expect(page.getByText('Removed, reply to send', { exact: true })).toBeVisible();
  await page.getByLabel('Outcome').selectOption('complied');
  await page
    .getByLabel('The reply as sent')
    .fill(`Nothing named in ${reference} is on the platform any longer.`);
  await page.getByRole('button', { name: 'Record the reply and close' }).click();
  await expect(page.getByText('Reply recorded. The order is closed.')).toBeVisible();
  const trail = page.getByRole('table', { name: 'Audit trail' });
  await expect(trail.getByText('Order recorded')).toBeVisible();
  await expect(trail.getByText('Reply recorded')).toBeVisible();
  // The content table back at its start, its kind and id in view (Remove scrolled it sideways).
  await page
    .getByRole('table', { name: 'Content' })
    .evaluate((table) => table.parentElement?.scrollTo({ left: 0 }));
  await shot(
    page,
    7,
    'Reply and close the order',
    'Record the reply exactly as it was sent. The order closes, and its trail keeps every step for an audit.',
    { fullPage: true },
  );
});
