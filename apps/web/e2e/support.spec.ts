// Support from the app (docs/design/support.md §8): a customer raises a formal grievance, sees it
// acknowledged on receipt with its 15-day deadline; Support replies and resolves it through the
// API (the desk's screens have their own spec in apps/ops); the customer reads the resolution and
// rates the help once. Axe finds no serious violations on the public page, the form or the ticket.
import { expect, test } from '@playwright/test';
import { act, noSeriousViolations } from './journey';
import { coreApi, customerSession, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';

test('a customer’s grievance is acknowledged, answered, resolved and rated', async ({
  page,
  context,
}) => {
  const staff = await staffToken();
  // The public page names the officer and the timelines and leads to the form.
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'Grievance Officer' })).toBeVisible();
  await expect(page.getByText(/resolve it within 15 days/)).toBeVisible();
  // How a court, an agency or a person sends a takedown order or an urgent complaint (FG-02).
  await expect(
    page.getByRole('heading', { name: 'Orders and urgent complaints about content' }),
  ).toBeVisible();
  await expect(page.getByText(/within 36 hours of receiving it/)).toBeVisible();
  await noSeriousViolations(page);

  await customerSession(context, `support-${Date.now()}@example.com`, WEB);
  await page.goto('/account/support/new');
  await expect(page.getByText(/acknowledged as soon as we receive it/)).toBeVisible();
  await noSeriousViolations(page);
  await page.getByRole('radio', { name: /Formal grievance/ }).check();
  const subject = `Site left unsafe (${Date.now()})`;
  await page.getByLabel('Title').fill(subject);
  await page.getByLabel('Your message').fill('Loose wiring was left exposed after the work.');
  await act(page, 'Send the request');
  await expect(page).toHaveURL(/\/account\/support\/tkt_[0-9A-Z]{26}\?notice=ticket_opened/);
  const id = page.url().split('/account/support/')[1]!.split('?')[0]!;

  // Acknowledged on receipt; resolved within 15 days (IT Rules 2021 r.3(2)(a)).
  const facts = page.getByRole('complementary', { name: 'Request details' });
  await expect(facts.getByText('Acknowledged')).toBeVisible();
  const resolveBy = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(Date.now() + 15 * 86_400_000));
  await expect(facts.getByText(`By ${resolveBy}`)).toBeVisible();
  await expect(page.getByText('You opened this request')).toBeVisible();
  await noSeriousViolations(page);

  // Support replies, adds a note the customer never sees, and resolves it.
  const api = coreApi(staff);
  const params = { params: { path: { id } } };
  const reply = await api.POST('/admin/support/tickets/{id}/entries', {
    ...params,
    body: { kind: 'reply', body: 'An electrician will make it safe today.' },
  });
  expect(reply.error, JSON.stringify(reply.error)).toBeUndefined();
  await api.POST('/admin/support/tickets/{id}/entries', {
    ...params,
    body: { kind: 'note', body: 'E2E internal note: never shown.' },
  });
  const resolved = await api.POST('/admin/support/tickets/{id}/status', {
    ...params,
    body: { status: 'resolved', resolution: 'The wiring was made safe and checked.' },
  });
  expect(resolved.data?.status, JSON.stringify(resolved.error)).toBe('resolved');

  await page.reload();
  await expect(page.getByText('An electrician will make it safe today.')).toBeVisible();
  await expect(page.getByText('E2E internal note: never shown.')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'How we resolved it' })).toBeVisible();
  await expect(page.getByText(/Writing reopens this request/)).toBeVisible();

  // The customer rates the help once, with the keyboard-operable radio group.
  await page.getByRole('radio', { name: '3 out of 5' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '4 out of 5' })).toBeChecked();
  await page.getByLabel('A comment (optional)').fill('Quick and clear.');
  await noSeriousViolations(page);
  await act(page, 'Send the rating');
  await expect(page.getByRole('status')).toContainText('Thank you for rating our help');
  await expect(page.getByText('You rated our help 4 out of 5. Thank you.')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);

  // It lists with the others.
  await page.goto('/account/support');
  await expect(
    page.getByRole('link', { name: new RegExp(subject.replace(/[()]/g, '\\$&')) }),
  ).toBeVisible();
  await noSeriousViolations(page);
});
