// The staff roles' settings permissions (docs/design/configuration.md §4, Q3): Finance edits
// statutory keys and is a second person; an admin edits commercial and brand keys and is a second
// person; Ops and Support only reach the settings their own domain permissions edit.
import { describe, expect, it } from 'vitest';
import { ORG_ROLES, roleFitsOrg, STAFF_ROLES, type StaffRole } from '../src/roles';

const configOf = (role: StaffRole) =>
  STAFF_ROLES[role].filter((p) => p.startsWith('config:')).sort();

describe('settings permissions by role', () => {
  it('follow the design', () => {
    expect(configOf('finance')).toEqual(['config:activate', 'config:read', 'config:tax:manage']);
    // config:tax:manage is Finance's alone (§4); an admin is not a statutory editor.
    expect(configOf('admin')).toEqual([
      'config:activate',
      'config:brand:manage',
      'config:manage',
      'config:read',
    ]);
    expect(configOf('ops')).toEqual([]);
    expect(configOf('support')).toEqual([]);
  });
});

// The definition register (docs/design/adaptability.md §3): Ops and Finance read the Customise
// console; only admins draft definitions; the second person is config:activate as for settings.
describe('customise permissions by role', () => {
  const customiseOf = (role: StaffRole) =>
    STAFF_ROLES[role]
      .filter((p) => /^(customise:|approvals:policies:|providers:manage|webhooks:manage)/.test(p))
      .sort();

  it('follow the design', () => {
    expect(customiseOf('admin')).toEqual([
      'approvals:policies:manage',
      'customise:manage',
      'customise:read',
      'providers:manage',
      'webhooks:manage',
    ]);
    expect(customiseOf('finance')).toEqual(['customise:read']);
    expect(customiseOf('ops')).toEqual(['customise:read']);
    expect(customiseOf('support')).toEqual([]);
  });
});

// Pro team (docs/design/pro-team.md §3): each vendor role gets only its part of Pro.
describe('vendor roles', () => {
  const has = (role: keyof typeof ORG_ROLES, permission: string) =>
    (ORG_ROLES[role] as readonly string[]).includes(permission);

  it('follow the matrix', () => {
    expect(has('accountant', 'org:money:read')).toBe(true);
    expect(has('accountant', 'org:money:manage')).toBe(false);
    expect(has('supervisor', 'org:projects:site')).toBe(true);
    expect(has('estimator', 'org:projects:quote')).toBe(true);
    for (const role of ['estimator', 'supervisor', 'accountant'] as const) {
      expect(has(role, 'org:projects:manage')).toBe(false);
      expect(has(role, 'org:members:invite')).toBe(false);
      expect(has(role, 'org:network:own_check')).toBe(true);
    }
    expect(has('estimator', 'org:money:read')).toBe(false);
    expect(has('supervisor', 'org:projects:quote')).toBe(false);
    expect(has('estimator', 'org:projects:site')).toBe(false);
    // The crew roster (crew-attendance.md Q6): owners and supervisors, never the accountant.
    expect(has('supervisor', 'org:crew:manage')).toBe(true);
    expect(has('estimator', 'org:crew:manage')).toBe(false);
    expect(has('accountant', 'org:crew:manage')).toBe(false);
    // The off-platform toolkit (toolkit.md Q1): estimators keep it, accountants read it.
    expect(has('estimator', 'org:toolkit:manage')).toBe(true);
    expect(has('accountant', 'org:toolkit:read')).toBe(true);
    expect(has('accountant', 'org:toolkit:manage')).toBe(false);
    expect(has('supervisor', 'org:toolkit:read')).toBe(false);
    expect(has('member', 'org:toolkit:read')).toBe(false);
  });

  it('keeps the owner a superset of every other role', () => {
    for (const role of Object.keys(ORG_ROLES) as (keyof typeof ORG_ROLES)[]) {
      expect(ORG_ROLES.owner).toEqual(expect.arrayContaining([...ORG_ROLES[role]]));
    }
  });

  it('limits the vendor roles to vendor businesses', () => {
    expect(roleFitsOrg('supervisor', 'vendor')).toBe(true);
    expect(roleFitsOrg('supervisor', 'seller')).toBe(false);
    expect(roleFitsOrg('member', 'seller')).toBe(true);
    expect(roleFitsOrg('owner', 'household')).toBe(true);
  });
});

// A buying organisation's purchases (docs/design/purchasing.md P1, TD-02): owners and purchasers
// prepare them, members read them, and the purchaser holds no money and no team.
describe('purchasing roles', () => {
  const has = (role: keyof typeof ORG_ROLES, permission: string) =>
    (ORG_ROLES[role] as readonly string[]).includes(permission);

  it('lets owners and purchasers prepare and members only read', () => {
    for (const role of ['owner', 'purchaser'] as const) {
      expect(has(role, 'org:purchases:read')).toBe(true);
      expect(has(role, 'org:purchases:prepare')).toBe(true);
    }
    expect(has('member', 'org:purchases:read')).toBe(true);
    expect(has('member', 'org:purchases:prepare')).toBe(false);
    for (const p of ['org:money:read', 'org:members:invite', 'org:manage', 'org:offers:manage']) {
      expect(has('purchaser', p)).toBe(false);
    }
    for (const role of ['estimator', 'supervisor', 'accountant'] as const) {
      expect(has(role, 'org:purchases:prepare')).toBe(false);
    }
  });

  // purchasing.md P10 (TD-05): owners approve by role and keep the policy; others by its naming.
  it('lets owners alone hold the approval of purchases', () => {
    expect(has('owner', 'org:purchases:approve')).toBe(true);
    for (const role of ['purchaser', 'member', 'estimator', 'supervisor', 'accountant'] as const) {
      expect(has(role, 'org:purchases:approve')).toBe(false);
    }
  });

  // purchasing.md P5 (TD-04): a purchaser hands a purchase on and never places it.
  it('lets owners alone place a purchase', () => {
    expect(has('owner', 'org:purchases:place')).toBe(true);
    for (const role of ['purchaser', 'member', 'estimator', 'supervisor', 'accountant'] as const) {
      expect(has(role, 'org:purchases:place')).toBe(false);
    }
  });

  // goods-receiving.md R3 (TD-10): owners and receivers record what arrived; a receiver nothing more.
  it('lets owners and receivers alone receive, and a receiver hold no money or purchase', () => {
    for (const role of ['owner', 'receiver'] as const) {
      expect(has(role, 'org:purchases:receive')).toBe(true);
    }
    for (const role of ['purchaser', 'member', 'estimator', 'supervisor', 'accountant'] as const) {
      expect(has(role, 'org:purchases:receive')).toBe(false);
    }
    for (const p of [
      'org:purchases:prepare',
      'org:purchases:place',
      'org:purchases:approve',
      'org:money:read',
      'org:manage',
    ]) {
      expect(has('receiver', p)).toBe(false);
    }
    expect(roleFitsOrg('receiver', 'trade_buyer')).toBe(true);
    expect(roleFitsOrg('receiver', 'seller')).toBe(false);
  });

  // equipment-rental.md §4 (TX-06): an owner's machines for hire and their bookings are the owner's.
  it('lets owners alone keep machines for hire', () => {
    expect(has('owner', 'org:rentals:manage')).toBe(true);
    for (const role of [
      'member',
      'purchaser',
      'receiver',
      'custodian',
      'estimator',
      'supervisor',
      'accountant',
    ] as const) {
      expect(has(role, 'org:rentals:manage')).toBe(false);
    }
  });

  // site-inventory.md S11 (TD-26): owners and custodians keep site stock; a custodian nothing more.
  it('lets owners and custodians alone keep site stock, and a custodian hold no money or purchase', () => {
    for (const role of ['owner', 'custodian'] as const) {
      expect(has(role, 'org:stock:keep')).toBe(true);
    }
    for (const role of [
      'purchaser',
      'receiver',
      'member',
      'estimator',
      'supervisor',
      'accountant',
    ] as const) {
      expect(has(role, 'org:stock:keep')).toBe(false);
    }
    expect(has('custodian', 'org:purchases:read')).toBe(true);
    for (const p of [
      'org:purchases:prepare',
      'org:purchases:place',
      'org:purchases:approve',
      'org:purchases:receive',
      'org:money:read',
      'org:manage',
    ]) {
      expect(has('custodian', p)).toBe(false);
    }
    expect(roleFitsOrg('custodian', 'vendor')).toBe(true);
    expect(roleFitsOrg('custodian', 'trade_buyer')).toBe(true);
    expect(roleFitsOrg('custodian', 'seller')).toBe(false);
  });

  it('gives the purchaser role to businesses that buy for work only', () => {
    expect(roleFitsOrg('purchaser', 'vendor')).toBe(true);
    expect(roleFitsOrg('purchaser', 'trade_buyer')).toBe(true);
    expect(roleFitsOrg('purchaser', 'seller')).toBe(false);
    expect(roleFitsOrg('purchaser', 'household')).toBe(false);
  });
});

// A designer business's design work (docs/design/design-architecture.md DA3, TX-01): owners keep
// it, members read it, and no other role holds either.
describe('design roles', () => {
  const has = (role: keyof typeof ORG_ROLES, permission: string) =>
    (ORG_ROLES[role] as readonly string[]).includes(permission);

  it('lets owners keep design work and gives members none of it', () => {
    expect(has('owner', 'org:design:read')).toBe(true);
    expect(has('owner', 'org:design:manage')).toBe(true);
    // Members do not read customers' briefs until a designer role exists.
    expect(has('member', 'org:design:read')).toBe(false);
    expect(has('member', 'org:design:manage')).toBe(false);
  });

  it('gives the team and buying roles no design permission', () => {
    for (const role of [
      'estimator',
      'supervisor',
      'accountant',
      'purchaser',
      'receiver',
      'custodian',
    ] as const) {
      expect(has(role, 'org:design:read')).toBe(false);
      expect(has(role, 'org:design:manage')).toBe(false);
    }
  });
});
