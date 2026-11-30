// The local stack's demo businesses (`pnpm seed:local`, seed-local.ts): a vendor for Pro and an
// anchor seller for the store, each with its owner. An edition seeds only the kinds it has
// (editions.md E-D9): Materials the seller, Projects the vendor, Combined both, as before (E4).
import type { Edition } from '@platform/kernel';
import { orgKindOn } from './orgs/service';

export interface DemoOrg {
  kind: 'vendor' | 'seller';
  owner: { phone: string; email: string; name: string };
  displayName: string;
  legalName: string;
}

export const DEMO_ORGS: readonly DemoOrg[] = [
  {
    kind: 'vendor',
    owner: { phone: '+919900000002', email: 'vendor@example.com', name: 'Demo Vendor' },
    displayName: 'Sharma Interiors',
    legalName: 'Sharma Interiors LLP',
  },
  // An anchor seller (D16), for materials orders (R1-11).
  {
    kind: 'seller',
    owner: { phone: '+919900000003', email: 'seller@example.com', name: 'Demo Seller' },
    displayName: 'Kaveri Building Supplies',
    legalName: 'Kaveri Building Supplies Private Limited',
  },
];

/** The demo businesses this edition has: opening another product's kind is refused (E-D9). */
export const demoOrgsFor = (edition: Edition): readonly DemoOrg[] =>
  DEMO_ORGS.filter((org) => orgKindOn(edition, org.kind));
