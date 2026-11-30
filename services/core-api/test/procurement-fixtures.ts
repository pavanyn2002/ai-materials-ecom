// Procurement fixtures (docs/design/procurement.md): vendor A verified as a business, the commerce
// fixtures' project contracted to it with three milestones, two lines on its materials list, and
// placing a job's purchase. Shared by procurement's and working capital's tests.
import { randomUUID } from 'node:crypto';
import { createSealer, keyedHash } from '@platform/db-kit';
import { expect } from 'vitest';
import { networkParties, projectContracts, projectMilestones } from './schema';
import { PROJECT } from './commerce-fixtures';
import { ORG_A, type Harness } from './harness';
import { CONTACT, type marketplaceFixtures } from './marketplace-fixtures';

export const CONTRACT = 'pct_01M4T00000000000000000CT01';
export const ms = (n: number) => `pms_01M4T0000000000000000MS00${n}`;
/** The commerce fixtures' project, as vendor A's routes name it. */
export const job = { params: { path: { orgId: ORG_A, projectId: PROJECT } } };

export function procurementFixtures(
  harness: () => Harness,
  m: ReturnType<typeof marketplaceFixtures>,
) {
  const owner = () => harness().client('org-owner');

  /** Vendor A verified in Network, as R1-14's vendors buy for their business. */
  async function verifiedVendor(tier: string | null = null, verifiedAt?: Date) {
    const h = harness();
    const now = h.clock.now();
    await h.service.db.insert(networkParties).values({
      orgId: ORG_A,
      kind: 'vendor',
      status: 'verified',
      legalName: 'Ravi Kumar Tiling',
      businessType: 'proprietorship',
      panEnc: createSealer(h.crm.dataKey).seal('ABCPE1234F'),
      panHash: keyedHash(h.crm.hmacKey, 'ABCPE1234F'),
      panVerifiedAt: now,
      gstClassification: 'registered',
      gstin: '29ABCPE1234F1Z5',
      gstinVerifiedAt: now,
      gstStateCode: '29',
      suppliesMaterials: true,
      trades: ['tiling'],
      servicePincodes: ['560038'],
      maxConcurrentJobs: 2,
      registeredAddress: {
        line1: '42 Indiranagar 100 Feet Road',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560038',
      },
      tradeTier: tier,
      verifiedAt: verifiedAt ?? now,
      payoutStatus: 'activated',
      createdBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
    });
  }

  /** The project's contract and three milestones: the first funded, the next two to come. */
  async function milestones() {
    const h = harness();
    const now = h.clock.now();
    await h.service.db.insert(projectContracts).values({
      id: CONTRACT,
      projectId: PROJECT,
      version: 1,
      vendorOrgId: ORG_A,
      // A contract comes from a quote or a package (projects.md); its rows are not read here.
      quoteId: 'pqt_01M4T00000000000000000QT01',
      document: {},
      contractValuePaise: 30_000_00n,
      status: 'signed',
      createdAt: now,
    });
    const row = (n: number, title: string, dueOn: string, status: string) => ({
      id: ms(n),
      projectId: PROJECT,
      contractId: CONTRACT,
      position: n,
      title,
      kind: 'work' as const,
      amountPaise: 10_000_00n,
      gstPaise: 0n,
      taxablePaise: 10_000_00n,
      dueOn,
      status: status as never,
      updatedAt: now,
    });
    await h.service.db
      .insert(projectMilestones)
      .values([
        row(1, 'Demolition', '2026-10-20', 'funded'),
        row(2, 'Floor tiling', '2026-10-30', 'pending'),
        row(3, 'Handover', '2026-11-10', 'pending'),
      ] as never);
  }

  /** The market, the vendor verified with a 5% default tier, milestones, and two list lines. */
  async function readyJob(verifiedAt?: Date) {
    const set = await m.market();
    const added = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: {
        tier: 'pro_silver',
        scope: 'default',
        discountBps: 500,
        effectiveFrom: harness().clock.now().toISOString(),
      },
    });
    expect(added.response.status, JSON.stringify(added.error)).toBe(201);
    await verifiedVendor('pro_silver', verifiedAt);
    await milestones();
    const list = async (variantId: string, quantity: number) => {
      const res = await owner().POST('/v1/orgs/{orgId}/projects/{projectId}/materials', {
        ...job,
        body: { variantId, quantity },
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
      return res.data!.id;
    };
    const tileLine = await list(set.tiles, 10);
    const glueLine = await list(set.adhesive, 4);
    return { ...set, tileLine, glueLine };
  }

  /** The owner places a job's purchase; `payWith` pays it from the business's line (WC4). */
  const place = (
    lines: { listItemId: string; quantity: number; offerId?: string }[],
    milestoneId = ms(2),
    payWith?: 'checkout' | 'trade_credit',
  ) =>
    owner().POST('/v1/orgs/{orgId}/projects/{projectId}/procurement/orders', {
      ...job,
      params: { ...job.params, header: { 'idempotency-key': randomUUID() } },
      body: { lines, milestoneId, contact: CONTACT, ...(payWith ? { payWith } : {}) },
    });

  return { owner, verifiedVendor, milestones, readyJob, place };
}
