// Signed-in devices (ASVS 3.3.4, pro-team.md T6): every session is listed, this one marked and
// never offered for signing out on its own; the others can go one at a time or all at once.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const SESSIONS = [
  {
    id: 'ses_01M4T000000000000000000001',
    issuedAt: '2026-10-01T06:00:00.000Z',
    lastSeenAt: '2026-10-22T06:00:00.000Z',
    userAgent: null,
    deviceLabel: 'Chrome on Android',
    current: true,
  },
  {
    id: 'ses_01M4T000000000000000000002',
    issuedAt: '2026-09-01T06:00:00.000Z',
    lastSeenAt: '2026-09-02T06:00:00.000Z',
    userAgent: null,
    deviceLabel: 'Safari on Mac',
    current: false,
  },
];

const ME = {
  user: { id: 'usr_1', displayName: 'Asha', status: 'active', locale: 'en-IN' },
  identities: [
    {
      id: 'idn_01M4T000000000000000000001',
      kind: 'email',
      masked: 'a•••@example.in',
      verified: true,
      primary: true,
    },
    {
      id: 'idn_01M4T000000000000000000002',
      kind: 'phone',
      masked: '+91••••••4321',
      verified: true,
      primary: false,
    },
  ],
  organisations: [],
  activeOrgId: null,
  permissions: [],
};

vi.mock('../src/app/account/(signed-in)/security/actions', () => ({
  signOutDevice: async () => undefined,
  signOutOthers: async () => undefined,
}));
vi.mock('../src/app/account/(signed-in)/security/contact-actions', () => ({
  startContactChange: async () => undefined,
  confirmContactChange: async () => undefined,
  addContact: async () => undefined,
  verifyContact: async () => undefined,
  removeContact: async () => undefined,
}));
vi.mock('../src/lib/account/session', () => ({
  requireCustomer: async () => ({ token: 'tok_1', userId: 'usr_1', displayName: 'Asha' }),
  identity: () => ({
    GET: async (path: string) =>
      path === '/v1/me'
        ? { data: ME, response: { status: 200 } }
        : { data: { sessions: SESSIONS }, response: { status: 200 } },
  }),
}));

const { default: SecurityPage } = await import('../src/app/account/(signed-in)/security/page');

describe('the signed-in devices page', () => {
  it('marks this device and offers signing out the others', async () => {
    const html = renderToStaticMarkup(
      await SecurityPage({ searchParams: Promise.resolve({ notice: 'others_signed_out' }) }),
    );
    expect(html).toContain('Chrome on Android (this device)');
    expect(html).toContain('Safari on Mac');
    expect(html.match(/Sign out this device/g)).toHaveLength(1);
    expect(html).toContain(`value="${SESSIONS[1]!.id}"`);
    expect(html).not.toContain(`value="${SESSIONS[0]!.id}"`);
    expect(html).toContain('Sign out all other devices (1)');
    expect(html).toContain('Every other device is signed out.');
  });
});

const render = async (params: Record<string, string>) =>
  renderToStaticMarkup(await SecurityPage({ searchParams: Promise.resolve(params) }));

describe('the phone and email section (identity.md §4.6)', () => {
  it('lists the contacts, the main one marked, and starts with a code on the current one', async () => {
    const html = await render({});
    expect(html).toContain('Your phone and email');
    expect(html).toContain('a•••@example.in');
    expect(html).toContain('+91••••••4321');
    expect(html).toContain('>Main<');
    expect(html).toContain('Change your phone or email');
    expect(html).not.toContain('New phone number or email address');
  });

  it('asks for the step-up code, saying where it went', async () => {
    const html = await render({
      stage: 'confirm',
      challenge: 'otp_01M4T000000000000000000009',
      sentTo: 'a•••@example.in',
    });
    expect(html).toContain('We sent a 6-digit code to a•••@example.in.');
    expect(html).toContain('value="otp_01M4T000000000000000000009"');
    expect(html).toContain('Send a new code');
  });

  it('does not repeat a contact the address made up', async () => {
    const html = await render({
      stage: 'confirm',
      challenge: 'otp_01M4T000000000000000000009',
      sentTo: 'call 1800 FAKE',
    });
    expect(html).not.toContain('1800 FAKE');
    expect(html).toContain('your current phone or email');
  });

  it('after step-up takes the new contact and offers removing either', async () => {
    const html = await render({ stage: 'change' });
    expect(html).toContain('New phone number or email address');
    expect(html).toContain('Replace the one I have of this kind');
    expect(html).toContain('Remove a•••@example.in');
    expect(html).toContain('Remove +91••••••4321');
  });

  it('asks for the new contact’s code, and says what an error meant', async () => {
    const html = await render({
      stage: 'verify',
      challenge: 'otp_01M4T000000000000000000010',
      error: 'IDENTITY_IN_USE',
    });
    expect(html).toContain('We sent a 6-digit code to the new phone or email.');
    expect(html).toContain('Add it');
    expect(html).toContain('That phone or email is already on another account.');
  });
});
