// The guide's help and privacy flow: the public support page, a formal grievance acknowledged,
// answered, resolved and rated; then the privacy page, a download of the customer's data after a
// code, and an erasure asked for and called off during its cooling-off. Derived from
// support.spec.ts (Support's reply and resolution through the API) and data-rights.spec.ts (the
// code on the confirm page, the zip gathered by workers, the erasure scheduled and cancelled).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { act } from '../journey';
import { codeFor, coreApi, customerSession, mailMark, staffToken } from '../stack';
import { guide, WEB } from './guide-kit';

/** Asks for the code until the cooldown allows it, then enters it (data-rights.spec.ts). */
async function confirmWithCode(
  page: Page,
  email: string,
  button: string,
  before: () => Promise<void>,
  tick = false,
) {
  const seen = await mailMark(email);
  const confirmPage = page.getByRole('heading', { level: 1, name: 'Confirm it is you' });
  await expect(async () => {
    if (!(await confirmPage.isVisible())) {
      await page.getByRole('button', { name: button }).click({ timeout: 5_000 });
    }
    await expect(confirmPage).toBeVisible({ timeout: 5_000 });
  }).toPass({ intervals: [5_000], timeout: 60_000 });
  await page.getByRole('textbox', { name: 'Code' }).fill(await codeFor(email, seen));
  if (tick) await page.getByRole('checkbox').check();
  await before();
  await page.getByRole('button', { name: /^Confirm and / }).click();
  await expect(page).toHaveURL(/\/account\/privacy\?notice=/);
}

test('get help and manage your privacy: a grievance resolved, your data downloaded', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const shot = guide(page, 'help-and-privacy');
  const staff = await staffToken();

  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'Grievance Officer' })).toBeVisible();
  await expect(page.getByText(/resolve it within 15 days/)).toBeVisible();
  await shot(
    'Find help and the Grievance Officer',
    'The support page explains how to get help, names the Grievance Officer and says how quickly complaints are acknowledged and resolved.',
    { fullPage: true },
  );

  const email = `farah.khan.${randomUUID().slice(0, 8)}@example.com`;
  await customerSession(context, email, WEB);
  await page.goto('/account/support/new');
  await expect(page.getByText(/acknowledged as soon as we receive it/)).toBeVisible();
  await page.getByRole('radio', { name: /Formal grievance/ }).check();
  await page.getByLabel('Title').fill('Site left unsafe after the work');
  await page.getByLabel('Your message').fill('Loose wiring was left exposed after the work.');
  await shot(
    'Raise a request or a grievance',
    'Signed in, open a support request. Choose a formal grievance for a complaint you want on record, give it a title and describe what happened.',
    { fullPage: true },
  );
  await act(page, 'Send the request');
  await expect(page).toHaveURL(/\/account\/support\/tkt_[0-9A-Z]{26}\?notice=ticket_opened/);
  const id = page.url().split('/account/support/')[1]!.split('?')[0]!;
  const facts = page.getByRole('complementary', { name: 'Request details' });
  await expect(facts.getByText('Acknowledged')).toBeVisible();
  await shot(
    'See it acknowledged',
    'Your request is acknowledged as soon as it arrives, with the date by which it must be resolved.',
    { fullPage: true },
  );

  // Support replies and resolves it (the desk's screens are Ops').
  const api = coreApi(staff);
  const params = { params: { path: { id } } };
  const reply = await api.POST('/admin/support/tickets/{id}/entries', {
    ...params,
    body: { kind: 'reply', body: 'An electrician will make it safe today.' },
  });
  expect(reply.error, JSON.stringify(reply.error)).toBeUndefined();
  const resolved = await api.POST('/admin/support/tickets/{id}/status', {
    ...params,
    body: { status: 'resolved', resolution: 'The wiring was made safe and checked.' },
  });
  expect(resolved.data?.status, JSON.stringify(resolved.error)).toBe('resolved');
  await page.reload();
  await expect(page.getByText('An electrician will make it safe today.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How we resolved it' })).toBeVisible();
  await page.getByRole('radio', { name: '3 out of 5' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '4 out of 5' })).toBeChecked();
  await page.getByLabel('A comment (optional)').fill('Quick and clear.');
  await shot(
    'Read the answer and rate the help',
    'Replies and the resolution appear on the request. Rate the help once it is resolved; writing again reopens the request.',
    { fullPage: true },
  );
  await act(page, 'Send the rating');
  await expect(page.getByText('You rated our help 4 out of 5. Thank you.')).toBeVisible();

  // The privacy page (data-rights.spec.ts).
  await page.goto(`${WEB}/account/privacy`);
  await expect(page.getByRole('heading', { level: 1, name: 'Your privacy' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Grievance Officer' })).toHaveAttribute(
    'href',
    '/support#grievance',
  );
  await shot(
    'Open your privacy page',
    'The privacy page is where you download everything the platform holds about you or ask for your account to be erased.',
    { fullPage: true },
  );

  await confirmWithCode(page, email, 'Download my data', () =>
    shot(
      'Confirm it is you',
      'Before your data is gathered or your account erased, the platform sends you a code. Enter it to confirm the request is yours.',
    ),
  );
  await expect(page.getByRole('status')).toContainText('We are gathering your data');
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Download the zip' })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 90_000 });
  await shot(
    'Download your data',
    'Your data is gathered from every part of the platform into one file. Download it when it is ready.',
    { target: page.locator('section#download') },
  );
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download the zip' }).click(),
  ]);
  const zip = readFileSync((await download.path())!);
  expect(zip.subarray(0, 2).toString('latin1')).toBe('PK');

  await page.goto(`${WEB}/account/privacy`);
  await confirmWithCode(page, email, 'Erase my account', async () => undefined, true);
  await expect(page.getByRole('status')).toContainText('will be erased on the date shown');
  await expect(page.getByText(/Your account will be erased on \d+ \w+ \d{4}/)).toBeVisible();
  await shot(
    'Ask to erase your account',
    'An erasure waits for a cooling-off period, shown here, in case you change your mind. After it, your account and data are erased part by part.',
    { target: page.locator('section#erase') },
  );
  await page.getByRole('button', { name: 'Keep my account' }).click();
  await expect(page.getByRole('status')).toContainText('Your account stays as it is.');
  await shot(
    'Change your mind',
    'Until the date shown, one tap on “Keep my account” calls the erasure off and nothing is lost.',
  );
});
