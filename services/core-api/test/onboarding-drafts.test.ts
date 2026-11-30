// Applications started on WhatsApp (docs/design/whatsapp-onboarding.md §4, §8): Comms' drafts and
// documents, the one-time link claimed once (W3), the application saved through its own route with
// the draft (W2) and its documents moved to the business (W6), expiry, masking (W4); and the CRM
// lead a finished WhatsApp enquiry opens (§5, W5).
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crmServiceFor } from '../src/crm-wiring';
import { crmActivities, crmLeads, mediaObjects } from './schema';
import type { CrmService } from '../src/modules/crm';
import { createNetworkService, networkOnboardingDrafts } from '../src/modules/network';
import { ORG_A, startHarness, type Harness } from './harness';

let h: Harness;
let crm: CrmService;

beforeAll(async () => {
  h = await startHarness();
  crm = crmServiceFor({ db: h.service.db, clock: h.clock, crm: h.crm, video: h.video });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const DAY_MS = 86_400_000;
const OWNER = 'usr_01M4T0000000000000000OWNER';
const CONVERSATION = 'cnv_01M4T0000000000000000CNV01';
/** A 1×1 PNG, as the WhatsApp mock gives for a photo. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('base64');

const FLOW = 'wfl_01M4T0000000000000000FW001';
const DRAFT = {
  kind: 'vendor',
  phone: '+91 99000 00001',
  conversationRef: CONVERSATION,
  flowRef: FLOW,
  displayName: 'Ravi Tiling Works',
  legalName: 'Ravi Kumar',
  businessType: 'proprietorship',
  gstClassification: 'registered',
  pan: 'ABCPE1234F',
  gstin: '29ABCPE1234F1Z5',
  trades: ['tiling'],
  servicePincodes: ['560038'],
} as const;

const comms = () => h.client('svc-comms');
const save = (body: object = DRAFT, token = 'svc-comms') =>
  h.client(token).PUT('/internal/onboarding-drafts', { body: body as never });
const addDocument = (id: string, sourceRef: string, contentType = 'image/png', data = PNG) =>
  comms().POST('/internal/onboarding-drafts/{id}/documents', {
    params: { path: { id } },
    body: { sourceRef, contentType: contentType as never, dataBase64: data },
  });
const handover = (id: string) =>
  comms().POST('/internal/onboarding-drafts/{id}/handover', { params: { path: { id } } });
const claim = (token: string, as = 'org-owner') =>
  h.client(as).POST('/v1/me/onboarding-drafts/claim', { body: { token } });
const mine = (id: string, as = 'org-owner') =>
  h.client(as).GET('/v1/me/onboarding-drafts/{id}', { params: { path: { id } } });

/** The vendor's application as Pro's verification form sends it, filled from the draft. */
const APPLICATION = {
  legalName: 'Ravi Kumar',
  businessType: 'proprietorship',
  pan: 'ABCPE1234F',
  gstClassification: 'registered',
  gstin: '29ABCPE1234F1Z5',
  suppliesMaterials: false,
  trades: ['tiling'],
  servicePincodes: ['560038'],
  maxConcurrentJobs: 2,
} as const;
const apply = (whatsappDraftId?: string, as = 'org-owner') =>
  h.client(as).PUT('/v1/orgs/{orgId}/network', {
    params: { path: { orgId: ORG_A } },
    body: { ...APPLICATION, ...(whatsappDraftId ? { whatsappDraftId } : {}) } as never,
  });

/** W4: an ended draft keeps no PAN, GSTIN, names or link. */
async function expectErased(id: string) {
  expect(await draftRow(id)).toMatchObject({
    panEnc: null,
    gstin: null,
    legalName: null,
    displayName: null,
    tokenHash: null,
  });
}

const draftRow = async (id: string) =>
  (
    await h.service.db
      .select()
      .from(networkOnboardingDrafts)
      .where(eq(networkOnboardingDrafts.id, id))
  )[0]!;

/** A draft with one document, handed over and claimed by the vendor's owner. */
async function claimed() {
  const { data } = await save();
  expect((await addDocument(data!.id, 'wamid.media.1')).response.status).toBe(201);
  const link = await handover(data!.id);
  expect((await claim(link.data!.token)).response.status).toBe(200);
  return data!.id;
}

describe('Comms saves an application started on WhatsApp', () => {
  it('keeps one open draft per number and kind, refuses other callers and bad numbers', async () => {
    expect((await save(DRAFT, 'org-owner')).response.status).toBe(403);
    const first = await save();
    expect(first.response.status).toBe(200);
    const again = await save({ ...DRAFT, phone: '09900000001', displayName: 'Ravi Tiles' });
    expect(again.data?.id).toBe(first.data?.id);
    expect((await draftRow(first.data!.id)).displayName).toBe('Ravi Tiles');
    // Another kind from the same number is another draft.
    const seller = await save({ ...DRAFT, kind: 'seller', trades: [], servicePincodes: [] });
    expect(seller.data?.id).not.toBe(first.data?.id);
    // I4: a GSTIN is issued on its PAN; a seller is registered.
    expect((await save({ ...DRAFT, gstin: '29ABCPE9999F1Z5' })).response.status).toBe(400);
    expect(
      (await save({ ...DRAFT, kind: 'seller', gstClassification: 'unregistered', gstin: null }))
        .response.status,
    ).toBe(400);
    const row = await draftRow(first.data!.id);
    expect(row.panEnc).not.toContain('ABCPE1234F');
    expect(row.status).toBe('open');
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(30 * DAY_MS);
  });

  it('takes each document once, as Media checks it, kept no longer than KYC files (W6)', async () => {
    const { data } = await save();
    const first = await addDocument(data!.id, 'wamid.media.1');
    expect(first.response.status).toBe(201);
    const replay = await addDocument(data!.id, 'wamid.media.1');
    expect(replay.response.status).toBe(200);
    expect(replay.data?.mediaId).toBe(first.data?.mediaId);
    // A file that is not what its type says is refused, as an upload would be.
    expect((await addDocument(data!.id, 'wamid.media.2', 'image/jpeg')).response.status).toBe(422);
    for (const ref of ['wamid.media.3', 'wamid.media.4', 'wamid.media.5']) {
      expect((await addDocument(data!.id, ref)).response.status).toBe(201);
    }
    const full = await addDocument(data!.id, 'wamid.media.6');
    expect(full.error?.error.code).toBe('DRAFT_DOCUMENTS_FULL');
    const [media] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, first.data!.mediaId));
    expect(media).toMatchObject({ purpose: 'kyc_document', ownerKind: 'platform' });
    expect(media!.expiresAt!.getTime() - media!.createdAt.getTime()).toBe(30 * DAY_MS);
  });
});

describe('the one-time link (W3)', () => {
  it('is claimed by one signed-in person; a new link replaces the old', async () => {
    const { data } = await save();
    const old = await handover(data!.id);
    const link = await handover(data!.id);
    expect((await claim(old.data!.token)).error?.error.code).toBe('DRAFT_LINK_INVALID');
    const mineNow = await claim(link.data!.token);
    expect(mineNow.data).toMatchObject({
      id: data!.id,
      kind: 'vendor',
      status: 'claimed',
      displayName: 'Ravi Tiling Works',
      pan: 'ABCPE1234F',
      gstin: '29ABCPE1234F1Z5',
      trades: ['tiling'],
      documents: 0,
    });
    // A second tap by the same person changes nothing; anyone else is refused.
    expect((await claim(link.data!.token)).response.status).toBe(200);
    expect((await claim(link.data!.token, 'seller-owner')).error?.error.code).toBe('DRAFT_CLAIMED');
    expect((await mine(data!.id)).data?.id).toBe(data!.id);
    expect((await mine(data!.id, 'seller-owner')).response.status).toBe(404);
    // Comms cannot change a claimed draft.
    expect((await handover(data!.id)).error?.error.code).toBe('DRAFT_NOT_OPEN');
    expect((await claim(link.data!.token, 'svc-comms')).response.status).toBe(403);
  });

  it('stops working after 7 days, and the draft after 30', async () => {
    const { data } = await save();
    const link = await handover(data!.id);
    h.clock.advance(7 * DAY_MS);
    expect((await claim(link.data!.token)).error?.error.code).toBe('DRAFT_LINK_INVALID');
    const fresh = await handover(data!.id);
    expect((await claim(fresh.data!.token)).response.status).toBe(200);
    h.clock.advance(23 * DAY_MS);
    expect((await mine(data!.id)).response.status).toBe(404);
    const network = createNetworkService({
      db: h.service.db,
      clock: h.clock,
      provider: h.verification,
      payouts: h.payouts,
      keys: h.crm,
    });
    await network.poll();
    expect((await draftRow(data!.id)).status).toBe('expired');
    await expectErased(data!.id);
  });

  it('is claimed by one person when two open it at once', async () => {
    const { data } = await save();
    const link = await handover(data!.id);
    const both = await Promise.all([
      claim(link.data!.token, 'org-owner'),
      claim(link.data!.token, 'seller-owner'),
    ]);
    expect(both.map((r) => r.response.status).sort()).toEqual([200, 409]);
    const row = await draftRow(data!.id);
    expect(row.status).toBe('claimed');
    const winner = both.find((r) => r.response.status === 200)!;
    expect(winner.data?.id).toBe(data!.id);
  });
});

describe('the application saved from the draft (W2, the plan’s verify)', () => {
  it('goes through the usual route, marks the draft applied and gives Ops its documents', async () => {
    const id = await claimed();
    const saved = await apply(id);
    expect(saved.response.status).toBe(200);
    expect(saved.data?.party).toMatchObject({ status: 'draft', kind: 'vendor', panLast4: '234F' });
    const row = await draftRow(id);
    expect(row).toMatchObject({ status: 'applied', appliedOrgId: ORG_A, claimedBy: OWNER });
    expect(row.documentsAssignedAt).not.toBeNull();
    await expectErased(id);
    const media = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, row.documents[0]!.mediaId));
    expect(media[0]).toMatchObject({ ownerKind: 'org', ownerId: ORG_A });
    const ops = await h.client('staff-ops').GET('/admin/network/parties/{orgId}', {
      params: { path: { orgId: ORG_A } },
    });
    expect(ops.data?.documents).toEqual([
      expect.objectContaining({ mediaId: row.documents[0]!.mediaId, contentType: 'image/png' }),
    ]);
    // Used once: the same draft cannot fill another save.
    expect((await apply(id)).error?.error.code).toBe('DRAFT_NOT_FOUND');
    // No consent was recorded by the draft: the background check is still the vendor's to start.
    const owner = await h.client('org-owner').GET('/v1/orgs/{orgId}/network', {
      params: { path: { orgId: ORG_A } },
    });
    expect(owner.data?.latestCheck).toBeNull();
  });

  it('is refused for a draft of another kind, or someone else’s', async () => {
    const { data } = await save({ ...DRAFT, kind: 'seller', trades: [], servicePincodes: [] });
    const link = await handover(data!.id);
    await claim(link.data!.token);
    expect((await apply(data!.id)).error?.error.code).toBe('DRAFT_KIND_MISMATCH');
    expect((await draftRow(data!.id)).status).toBe('claimed');
    const other = await save({ ...DRAFT, phone: '+919900000002' });
    expect((await apply(other.data!.id)).error?.error.code).toBe('DRAFT_NOT_FOUND');
  });

  it('can be discarded by its person', async () => {
    const id = await claimed();
    expect(
      (
        await h.client('seller-owner').DELETE('/v1/me/onboarding-drafts/{id}', {
          params: { path: { id } },
        })
      ).response.status,
    ).toBe(404);
    const gone = await h.client('org-owner').DELETE('/v1/me/onboarding-drafts/{id}', {
      params: { path: { id } },
    });
    expect(gone.response.status).toBe(204);
    expect((await draftRow(id)).status).toBe('discarded');
    await expectErased(id);
    expect((await mine(id)).response.status).toBe(404);
  });

  it('keeps PAN, GSTIN and names out of the audit log (W4)', async () => {
    const id = await claimed();
    await apply(id);
    const rows = await h.service.db.select().from(auditLog).orderBy(asc(auditLog.id));
    const drafts = rows.filter((r) => r.action.startsWith('network.onboarding_draft.'));
    expect(drafts.map((r) => r.action)).toEqual([
      'network.onboarding_draft.open',
      'network.onboarding_draft.document_added',
      'network.onboarding_draft.link_issued',
      'network.onboarding_draft.claimed',
      'network.onboarding_draft.applied',
    ]);
    const text = JSON.stringify(rows.map((r) => [r.before, r.after]));
    expect(text).not.toContain('ABCPE1234F');
    expect(text).not.toContain('29ABCPE1234F1Z5');
  });
});

describe('flows that end or start again (review fixes)', () => {
  it('starts a new draft when the application is started again, without the old documents', async () => {
    const first = await save();
    await addDocument(first.data!.id, 'wamid.media.1');
    await handover(first.data!.id);
    // The same flow saved again (a retried hand-over) keeps its draft and documents.
    const retried = await save();
    expect(retried.data?.id).toBe(first.data!.id);
    expect((await draftRow(first.data!.id)).documents).toHaveLength(1);
    // A new flow from the same number: a new draft, no documents, no link.
    const again = await save({ ...DRAFT, flowRef: 'wfl_01M4T0000000000000000FW002' });
    expect(again.data?.id).not.toBe(first.data!.id);
    const fresh = await draftRow(again.data!.id);
    expect(fresh).toMatchObject({ status: 'open', documents: [], tokenHash: null });
    expect((await draftRow(first.data!.id)).status).toBe('discarded');
    await expectErased(first.data!.id);
  });

  it('lets Comms discard an open draft, but not one its person claimed', async () => {
    const discard = (id: string, token = 'svc-comms') =>
      h
        .client(token)
        .POST('/internal/onboarding-drafts/{id}/discard', { params: { path: { id } } });
    const { data } = await save();
    expect((await discard(data!.id, 'org-owner')).response.status).toBe(403);
    expect((await discard(data!.id)).data).toEqual({ status: 'discarded' });
    await expectErased(data!.id);
    const id = await (async () => {
      const other = await save({ ...DRAFT, flowRef: 'wfl_01M4T0000000000000000FW003' });
      const link = await handover(other.data!.id);
      await claim(link.data!.token);
      return other.data!.id;
    })();
    expect((await discard(id)).data).toEqual({ status: 'claimed' });
    expect((await mine(id)).data?.pan).toBe('ABCPE1234F');
  });

  it('saves the application and applies the draft together, or neither (W2)', async () => {
    const id = await claimed();
    const network = createNetworkService({
      db: h.service.db,
      clock: h.clock,
      provider: h.verification,
      payouts: h.payouts,
      keys: h.crm,
    });
    const actor = { type: 'user' as const, id: 'usr_01M4T00000000000000SELLER' };
    // Someone else's draft: applying it fails inside the save's transaction.
    await expect(
      network.save(ORG_A, 'vendor', APPLICATION as never, actor, {
        within: (tx) => network.drafts.applyIn(tx, id, ORG_A, actor.id, 'vendor', actor),
      }),
    ).rejects.toMatchObject({ code: 'DRAFT_NOT_FOUND' });
    const owner = await h.client('org-owner').GET('/v1/orgs/{orgId}/network', {
      params: { path: { orgId: ORG_A } },
    });
    expect(owner.response.status).toBe(404);
    expect((await draftRow(id)).status).toBe('claimed');
    // A failure after the write rolls the application back too.
    await expect(
      network.save(
        ORG_A,
        'vendor',
        APPLICATION as never,
        { type: 'user', id: OWNER },
        {
          within: async () => {
            throw new Error('a later step failed');
          },
        },
      ),
    ).rejects.toThrow('a later step failed');
    expect(
      (
        await h.client('org-owner').GET('/v1/orgs/{orgId}/network', {
          params: { path: { orgId: ORG_A } },
        })
      ).response.status,
    ).toBe(404);
  });

  it('moves the documents later when it could not at the save', async () => {
    const id = await claimed();
    await h.service.db
      .update(networkOnboardingDrafts)
      .set({ status: 'applied', appliedOrgId: ORG_A, appliedAt: h.clock.now() })
      .where(eq(networkOnboardingDrafts.id, id));
    const network = createNetworkService({
      db: h.service.db,
      clock: h.clock,
      provider: h.verification,
      payouts: h.payouts,
      keys: h.crm,
      draftMedia: {
        ingest: () => Promise.reject(new Error('not used')),
        assignOwner: async () => 1,
      },
    });
    expect(await network.drafts.settleDocuments()).toBe(1);
    expect((await draftRow(id)).documentsAssignedAt).not.toBeNull();
    expect(await network.drafts.settleDocuments()).toBe(0);
  });
});

describe('a WhatsApp enquiry becomes a lead (§5, W5)', () => {
  const enquiry = (flowId: string) => ({
    id: newId('evt'),
    type: 'comms.conversation.enquiry_completed.v1' as const,
    occurredAt: h.clock.now().toISOString(),
    producer: 'comms',
    data: {
      conversationId: CONVERSATION,
      flowId,
      serviceCode: 'tiling',
      propertyType: 'apartment' as const,
      pincode: '560038',
      budgetBand: '1l_3l' as const,
    },
  });

  it('opens the number’s lead with the answers once, and joins an open lead', async () => {
    h.conversations.set(CONVERSATION, {
      channel: 'whatsapp',
      phone: '+919900000001',
      latestInbound: null,
    });
    const flowId = 'wfl_01M4T0000000000000000FW001';
    await crm.handleEvent(enquiry(flowId));
    await crm.handleEvent(enquiry(flowId));
    const leads = await h.service.db.select().from(crmLeads);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      source: 'whatsapp',
      serviceCode: 'tiling',
      pincode: '560038',
      propertyType: 'apartment',
      budgetBand: '1l_3l',
      contactConsentAt: null,
    });
    const activities = await h.service.db
      .select()
      .from(crmActivities)
      .where(eq(crmActivities.leadId, leads[0]!.id));
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      kind: 'inbound_message',
      ref: `whatsapp-enquiry:${flowId}`,
      conversationId: CONVERSATION,
    });
    const staff = await h.client('staff-admin').GET('/admin/crm/leads/{id}', {
      params: { path: { id: leads[0]!.id } },
    });
    expect(staff.data?.lead).toMatchObject({ propertyType: 'apartment', budgetBand: '1l_3l' });

    // A second enquiry from the number joins the open lead and keeps what it knew.
    await crm.handleEvent({
      ...enquiry('wfl_01M4T0000000000000000FW002'),
      data: {
        ...enquiry('x').data,
        flowId: 'wfl_01M4T0000000000000000FW002',
        budgetBand: 'over_15l',
      },
    });
    const after = await h.service.db.select().from(crmLeads);
    expect(after).toHaveLength(1);
    expect(after[0]?.budgetBand).toBe('1l_3l');
  });
});
