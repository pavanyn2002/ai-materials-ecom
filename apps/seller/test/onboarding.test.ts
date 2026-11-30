// The onboarding steps (seller-hub.md §3, Q1): derived from Network's view, the pickup addresses
// and the categories, each state in words, the next step, and when a seller is ready to sell.
import { describe, expect, it } from 'vitest';
import {
  nextStep,
  onboardingSteps,
  readyToSell,
  type OnboardingInput,
} from '../src/lib/onboarding';
import type { NetworkView, PartyView } from '../src/lib/types';

const party = (over: Partial<PartyView> = {}): PartyView => ({
  orgId: 'org_1',
  kind: 'seller',
  status: 'draft',
  legalName: 'Kaveri Building Supplies Pvt Ltd',
  businessType: 'private_limited',
  panLast4: '234M',
  panVerified: true,
  panNameMatch: true,
  gstClassification: 'registered',
  gstin: '29AAECK1234M1Z2',
  gstinVerified: true,
  gstStateCode: '29',
  turnoverDeclaredFy: null,
  suppliesMaterials: true,
  trades: [],
  servicePincodes: [],
  maxConcurrentJobs: null,
  registeredAddress: {
    line1: '14 Old Madras Road',
    line2: null,
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560016',
  },
  carePhone: null,
  careEmail: null,
  udyamNumber: null,
  profession: null,
  tradeTier: null,
  statusNote: null,
  payoutStatus: 'none',
  bankLast4: null,
  verifiedAt: null,
  updatedAt: '2026-10-17T06:00:00.000Z',
  ...over,
});

const view = (over: Partial<PartyView> = {}, eligible = false): NetworkView => ({
  party: party(over),
  latestCheck: null,
  eligibility: { eligible, reasons: eligible ? [] : ['not_verified'] },
  licences: [],
  licencesMissing: [],
});

const input = (over: Partial<OnboardingInput> = {}): OnboardingInput => ({
  network: null,
  locations: [],
  categories: [],
  ...over,
});

/** Who the carrier asks for at a pickup (marketplace-orders.md Q13). */
const CONTACT = { name: 'Ravi Kumar', phone: '9876543210' };

const states = (i: OnboardingInput) => onboardingSteps(i).map((s) => [s.key, s.state]);

describe('the onboarding steps', () => {
  it('start with the business details, the rest later', () => {
    expect(states(input())).toEqual([
      ['business', 'todo'],
      ['locations', 'later'],
      ['categories', 'later'],
      ['review', 'later'],
      ['payout', 'later'],
      ['authority', 'later'],
    ]);
    expect(nextStep(onboardingSteps(input()))?.key).toBe('business');
  });

  it('ask for the checks still missing on a draft', () => {
    const steps = onboardingSteps(input({ network: view({ gstinVerified: false }) }));
    expect(steps[0]).toMatchObject({ state: 'todo', detail: expect.stringMatching(/PAN, GSTIN/) });
    expect(steps[3]).toMatchObject({ key: 'review', state: 'later' });
    const noAddress = onboardingSteps(input({ network: view({ registeredAddress: null }) }));
    expect(noAddress[0]?.state).toBe('todo');
    const locked = onboardingSteps(
      input({ network: view({ status: 'in_review', panVerified: false }) }),
    );
    expect(locked[0]?.state).toBe('blocked');
  });

  it('say what is done, what waits and what to send next', () => {
    const steps = onboardingSteps(
      input({
        network: view(),
        locations: [
          { status: 'closed', pickupContact: null },
          { status: 'active', pickupContact: CONTACT },
        ],
        categories: [{ status: 'requested', name: 'Tiles' }],
      }),
    );
    expect(steps.map((s) => [s.key, s.state, s.detail])).toEqual([
      ['business', 'done', 'PAN ending 234M verified, GSTIN 29AAECK1234M1Z2 active.'],
      ['locations', 'done', '1 pickup address ready to ship orders.'],
      ['categories', 'waiting', 'We are reviewing Tiles.'],
      ['review', 'todo', 'Send your application: your details are ready.'],
      ['payout', 'later', 'Opens once you are verified.'],
      ['authority', 'later', 'Once your details are saved.'],
    ]);
    expect(nextStep(steps)?.key).toBe('review');
  });

  it('name approved categories, a few at a time, and flag refusals', () => {
    const many = ['Tiles', 'Adhesives', 'Grout', 'Sanitaryware', 'Lighting'].map((name) => ({
      status: 'approved' as const,
      name,
    }));
    const approved = onboardingSteps(input({ network: view(), categories: many }));
    expect(approved[2]?.detail).toBe('Approved: Tiles, Adhesives, Grout and 2 more.');
    const refused = onboardingSteps(
      input({
        network: view(),
        categories: [
          { status: 'rejected', name: 'Lighting' },
          { status: 'revoked', name: null },
        ],
      }),
    );
    expect(refused[2]).toMatchObject({
      state: 'blocked',
      detail: 'Not approved for Lighting, a category. See our note, or ask for another.',
    });
    const none = onboardingSteps(
      input({ network: view(), categories: [{ status: 'withdrawn', name: 'Tiles' }] }),
    );
    expect(none[2]?.state).toBe('todo');
    expect(onboardingSteps(input({ network: view() }))[1]?.state).toBe('todo');
  });

  it("follow the review's decision", () => {
    const of = (status: PartyView['status']) =>
      onboardingSteps(input({ network: view({ status }) }))[3]?.state;
    expect(of('verified')).toBe('done');
    expect(of('in_review')).toBe('waiting');
    expect(of('rejected')).toBe('blocked');
    expect(of('suspended')).toBe('blocked');
  });

  it('follow the payout account at the bank', () => {
    const of = (
      payoutStatus: PartyView['payoutStatus'],
      status: PartyView['status'] = 'verified',
    ) => onboardingSteps(input({ network: view({ status, payoutStatus, bankLast4: '4321' }) }))[4];
    expect(of('none')).toMatchObject({ state: 'todo' });
    expect(of('none', 'in_review')).toMatchObject({ state: 'later' });
    expect(of('created')).toMatchObject({ state: 'waiting' });
    expect(of('activated')).toMatchObject({
      state: 'done',
      detail: 'Active, account ending 4321.',
    });
    for (const blocked of ['needs_clarification', 'suspended', 'outdated'] as const) {
      expect(of(blocked)?.state, blocked).toBe('blocked');
    }
  });
});

describe('ready to sell', () => {
  it('needs eligibility, an address that ships, the registered address and a category', () => {
    const ready = input({
      network: view({ status: 'verified', payoutStatus: 'activated' }, true),
      locations: [{ status: 'active', pickupContact: CONTACT }],
      categories: [{ status: 'approved', name: 'Tiles' }],
    });
    expect(readyToSell(ready)).toBe(true);
    const closed = { ...ready, locations: [{ status: 'closed' as const, pickupContact: CONTACT }] };
    expect(readyToSell(closed)).toBe(false);
    // M1: an open address without a pickup contact ships nothing (marketplace-orders.md Q13).
    const noContact = { ...ready, locations: [{ status: 'active' as const, pickupContact: null }] };
    expect(readyToSell(noContact)).toBe(false);
    expect(onboardingSteps(noContact)[1]).toMatchObject({
      state: 'todo',
      detail: 'Name who hands goods to the carrier at your address.',
    });
    const unregistered = view(
      { status: 'verified', payoutStatus: 'activated', registeredAddress: null },
      true,
    );
    expect(readyToSell({ ...ready, network: unregistered })).toBe(false);
    expect(readyToSell({ ...ready, categories: [{ status: 'requested', name: 'Tiles' }] })).toBe(
      false,
    );
    expect(readyToSell({ ...ready, network: view({ status: 'verified' }, false) })).toBe(false);
    expect(readyToSell(input())).toBe(false);
  });
});
