// The guide's flow for customer care and trust: a call logged as a ticket, summarised and answered
// with an AI draft the agent edits, an internal note, the ticket resolved; the review moderation
// queue; and a personal-data breach recorded with its notices and closed. Derived from
// support.spec.ts, ai.spec.ts (the summary and the suggested reply), reviews.spec.ts (the queue's
// head, which runs before that spec's data check) and breaches.spec.ts (a test record: nothing is
// sent anywhere).
import { expect, test, type Page } from '@playwright/test';
import { coreApi, signIn, userToken } from '../support';
import { guide, istAgo, notice, seed, unitOfRun } from './guide-kit';

const shot = guide('support-and-trust');

async function recordNotice(page: Page, kind: string, outcome: 'sent' | 'not_owed', body: string) {
  await page.getByLabel('Notice', { exact: true }).selectOption({ label: kind });
  await page.getByLabel('Outcome').selectOption(outcome);
  await page.getByLabel('Sent or decided at (IST)').fill(istAgo(5));
  if (outcome === 'sent')
    await page.getByLabel('How it was sent').fill('Email, as counsel advised');
  await page.getByLabel('The text as sent, or the reason').fill(body);
  await page.getByRole('button', { name: 'Record the notice' }).click();
  await expect(page.getByText('Notice recorded with its text.')).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Notices and their clocks' })
      .getByRole('row')
      .filter({ hasText: kind }),
  ).toContainText(outcome === 'sent' ? 'Sent' : 'Not owed');
}

test('guide: answer customers, moderate reviews and record a breach', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  const modules = page.getByRole('navigation', { name: 'Ops modules' });

  // A customer's question from the website, so the desk has a ticket waiting.
  const question = 'When will the tiler confirm the start date?';
  const asker = await userToken(`kavya.rao.${unitOfRun()}@example.com`);
  const asked = await coreApi(asker).POST('/v1/support/tickets', {
    body: {
      kind: 'question',
      subject: question,
      message: 'I accepted the quote yesterday and have not heard about the start date.',
    },
  });
  expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);

  // The desk and a call logged as a ticket.
  await modules.getByRole('link', { name: 'Support desk' }).click();
  await expect(page.getByRole('heading', { name: 'Support desk', level: 1 })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: question })).toBeVisible();
  await shot(
    page,
    1,
    'Work the support desk',
    'Every ticket waits here with its reply and resolve deadlines. Views gather those due soon, breached, grievances, disputes and your own.',
  );
  await page.getByRole('link', { name: 'Log a ticket' }).click();
  const subject = 'Tiles arrived cracked, Whitefield site';
  await page.getByLabel('Kind').selectOption('complaint');
  await page.getByLabel('Channel').selectOption('phone');
  await page.getByLabel('Customer id (optional)').fill(seed.customerId);
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('What they said').fill('Three boxes were cracked on arrival.');
  await shot(
    page,
    2,
    'Log a call as a ticket',
    'When a customer calls, log what they said, the kind of request and how they reached you. The ticket’s deadlines start at once.',
  );
  await page.getByRole('button', { name: 'Log the ticket' }).click();
  await expect(page).toHaveURL(/\/support\/tkt_[0-9A-Z]{26}\?notice=ticket_logged/);
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();
  await expect(page.getByText(/Reply in \d+h/)).toBeVisible();

  // The summary and a suggested reply, both drafts the agent owns.
  await page.getByRole('button', { name: 'Summarise this ticket' }).click();
  const panel = page.getByRole('region', { name: 'Summary' });
  await expect(panel.getByText('Drafted by AI.')).toBeVisible();
  await expect(panel.getByText('Next step', { exact: true })).toBeVisible();
  await shot(
    page,
    3,
    'Get a summary and a next step',
    'Ask for a summary of the ticket and a suggested next step. It is clearly marked as a draft for you to check.',
  );
  await page.getByRole('button', { name: 'Suggest a reply' }).click();
  const message = page.getByLabel('Message');
  await expect(message).toHaveValue(/Thank you for writing about/);
  await expect(page.getByText('Edit it into your own words before you send it.')).toBeVisible();
  await message.fill('Thank you for telling us. We are replacing the three boxes this week.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(notice(page, 'Reply sent to the customer.')).toBeVisible();
  const reply = page
    .locator('[data-slot="ticket-entries"] > li')
    .filter({ hasText: 'We are replacing the three boxes this week.' });
  await expect(reply.getByText('From an AI draft', { exact: true })).toBeVisible();
  // The reply lands at the foot of the timeline, below the summary: capture the timeline.
  await shot(
    page,
    4,
    'Reply in your own words',
    'A suggested reply fills the message box: edit it into your own words and send it. The ticket’s timeline then shows the reply as sent, marked as started from an AI draft.',
    { target: page.locator('#timeline') },
  );

  // An internal note, then resolved with words the customer receives.
  await page.getByLabel('Message').fill('Seller agreed to replace the boxes; delivery on Friday.');
  await page.getByRole('radio', { name: /Internal note/ }).check();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(notice(page, 'Internal note added.')).toBeVisible();
  await page.getByLabel('Move to').selectOption('resolved');
  await page
    .getByLabel('Resolution, sent to the customer (to resolve)')
    .fill('We replaced the three cracked boxes at no cost.');
  await page.getByRole('button', { name: 'Set status' }).click();
  await expect(notice(page, 'Resolved.')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Resolution sent to the customer' }),
  ).toBeVisible();
  await shot(
    page,
    5,
    'Add notes and resolve',
    'Internal notes stay with the team and are marked as such. To resolve a ticket, write the resolution; it is sent to the customer.',
    { fullPage: true },
  );

  // The review moderation queue.
  await modules.getByRole('link', { name: 'Reviews' }).click();
  await expect(page.getByRole('heading', { name: 'Reviews', level: 1 })).toBeVisible();
  await expect(page.getByText('A low or negative rating is never a reason.')).toBeVisible();
  await shot(
    page,
    6,
    'Moderate customer reviews',
    'New reviews wait here before they are published; on a new platform none is waiting yet. The policy is on the page: a low or negative rating is never a reason to reject one.',
  );

  // A personal-data breach, recorded with its notices and closed.
  await modules.getByRole('link', { name: 'Data breaches' }).click();
  await expect(
    page.getByRole('heading', { name: 'Personal-data breaches', level: 1 }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Record a breach' }).click();
  await expect(page.getByRole('heading', { name: 'Record a breach' })).toBeVisible();
  const title = 'Project page shown to another account';
  await page.getByLabel('Title').fill(title);
  await page
    .getByLabel('What happened')
    .fill('A cache served one project page to another signed-in account for ten minutes.');
  await page.getByLabel('Became aware at (IST)').fill(istAgo(60));
  await page.getByLabel('Addresses').check();
  await page.getByLabel('Customers').check();
  await shot(
    page,
    7,
    'Record a personal-data breach',
    'If personal data may have been exposed, record what happened, when you became aware of it, and whose data and which kinds were involved.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Record the breach' }).click();
  await expect(page).toHaveURL(/\/breaches\/pdb_[0-9A-Z]{26}\?notice=breach_recorded/);
  const clocks = page.getByRole('table', { name: 'Notices and their clocks' });
  await expect(clocks.getByText('Due', { exact: true })).toHaveCount(3);
  await shot(
    page,
    8,
    'Watch the notice deadlines',
    'Recording the breach starts the clocks for each notice the law asks for: to the Data Protection Board and to each person affected.',
  );

  await page.getByRole('combobox', { name: /^Step/ }).selectOption('contain');
  await page.getByLabel('Taken at (IST)').fill(istAgo(30));
  await page.getByLabel('What was done').fill('Cache purged and the route closed.');
  await page.getByRole('button', { name: 'Record the step' }).click();
  await expect(page.getByText('Step recorded.')).toBeVisible();
  await page.getByLabel('Contained at (IST)').fill(istAgo(30));
  await page.getByLabel('People affected (counted)').fill('2');
  await page.getByRole('button', { name: 'Save the facts' }).click();
  await expect(page.getByText('Facts saved.')).toBeVisible();
  await recordNotice(
    page,
    'Intimation to the Data Protection Board',
    'sent',
    `Intimation of ${title}: two customers' addresses shown to another account.`,
  );
  await recordNotice(
    page,
    'Detailed report to the Board',
    'sent',
    `Detailed report on ${title}: cause, timeline, containment and the notices given.`,
  );
  await recordNotice(
    page,
    'Notice to each person affected',
    'not_owed',
    'Counsel: both customers were told by phone the same day; no written notice is owed.',
  );
  await expect(clocks.getByText('Sent', { exact: true })).toHaveCount(2);
  await page.getByLabel('Closing note').fill('Contained, notices given, cache rules fixed.');
  await page.getByRole('button', { name: 'Close the breach' }).click();
  await expect(page.getByText('Breach closed.')).toBeVisible();
  const trail = page.getByRole('table', { name: 'Audit trail' });
  await expect(trail.getByText('Notice recorded')).toHaveCount(3);
  await shot(
    page,
    9,
    'Record each step and notice, then close',
    'Record the containment, the people affected and each notice with its exact text. Close the breach when everything is done; the trail keeps it all.',
    { fullPage: true },
  );
});
