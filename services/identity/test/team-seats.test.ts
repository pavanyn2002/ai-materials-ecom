// The Pro subscription's seats (docs/design/pro-subscription.md P6, P8): a vendor business invites
// only while its active members and live invitations are fewer than its plan's seats, as Network
// answers them before the invitation's transaction; a downgrade removes nobody and lets invitations
// already sent be accepted; Network not answering invites nobody; other kinds are not asked.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let h: Harness;
/** Network's answer per organisation (Free's two seats unless set), and whether it answers. */
const plans = new Map<string, number>();
const network = { down: false, asked: [] as string[] };

beforeAll(async () => {
  h = await startHarness({
    seats: async (orgId) => {
      network.asked.push(orgId);
      if (network.down) throw new Error('core-api unreachable');
      return plans.get(orgId) ?? 2;
    },
  });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  plans.clear();
  network.down = false;
  network.asked.length = 0;
});

async function signIn(value: string) {
  h.clock.advance(31_000);
  const { data } = await h
    .client()
    .POST('/v1/auth/otp/request', { body: { kind: 'phone', value } });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return verified.data?.sessionToken as string;
}

async function createOrg(token: string, kind: 'vendor' | 'seller' = 'vendor') {
  const res = await h.client(token).POST('/v1/orgs', { body: { kind, displayName: 'Sharma' } });
  return res.data?.id as string;
}

const invite = (owner: string, orgId: string, phone: string, role = 'supervisor' as const) =>
  h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
    params: { path: { orgId } },
    body: { kind: 'phone', value: phone, role },
  });

async function accept(phone: string) {
  const token = await signIn(phone);
  const [invitation] = (await h.client(token).GET('/v1/me/invitations')).data?.invitations ?? [];
  return h.client(token).POST('/v1/me/invitations/{membershipId}/accept', {
    params: { path: { membershipId: invitation?.id as string } },
  });
}

describe('seats on the plan (P6, P8)', () => {
  it('refuses a vendor’s third seat on Free, opens it on Pro, and keeps everyone after', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    expect((await invite(owner, orgId, '+919811111111')).response.status).toBe(201);
    const third = await invite(owner, orgId, '+919822222222');
    expect(third.response.status).toBe(409);
    expect(third.error?.error.code).toBe('PLAN_SEAT_LIMIT');
    expect(third.error?.error.details).toMatchObject({ seats: 2 });

    // Pro: up to its seats.
    plans.set(orgId, 25);
    expect((await invite(owner, orgId, '+919822222222')).response.status).toBe(201);
    expect((await invite(owner, orgId, '+919833333333')).response.status).toBe(201);

    // Back on Free: nobody removed; invitations sent may be accepted; a refresh is no new seat.
    plans.set(orgId, 2);
    expect((await accept('+919822222222')).response.status).toBe(200);
    expect((await invite(owner, orgId, '+919833333333')).response.status).toBe(201);
    const over = await invite(owner, orgId, '+919844444444');
    expect(over.error?.error.code).toBe('PLAN_SEAT_LIMIT');
    const members = await h.client(owner).GET('/v1/orgs/{orgId}/members', {
      params: { path: { orgId } },
    });
    expect(members.data?.members.length).toBe(4);
  });

  it('invites nobody while Network does not answer', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    network.down = true;
    const res = await invite(owner, orgId, '+919811111111');
    expect(res.response.status).toBe(503);
    expect(res.error?.error.code).toBe('ENTITLEMENTS_UNAVAILABLE');
    const members = await h.client(owner).GET('/v1/orgs/{orgId}/members', {
      params: { path: { orgId } },
    });
    expect(members.data?.members.length).toBe(1);
  });

  it('asks only for vendor businesses', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner, 'seller');
    network.down = true;
    const first = await invite(owner, orgId, '+919811111111', 'member' as never);
    const second = await invite(owner, orgId, '+919822222222', 'member' as never);
    expect([first.response.status, second.response.status]).toEqual([201, 201]);
    expect(network.asked).toEqual([]);
  });
});
