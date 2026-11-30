// Shared set-up for the design tests (docs/design/design-architecture.md): designer businesses as
// Network holds them, their principals, a stored upload, the settings, and a route as a person
// calls it.
import { createHash } from 'node:crypto';
import { createSealer, keyedHash } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { configValues, mediaObjects, networkParties } from './schema';
import { PRINCIPALS, type Harness } from './harness';

/** A ULID-shaped id with `tail` at the end (Crockford letters only). */
const ulid = (prefix: string, tail: string) =>
  `${prefix}_01M4T${'0'.repeat(26 - 5 - tail.length)}${tail}`;

export const DESIGNER = ulid('org', 'DSGN1');
export const DESIGNER_TWO = ulid('org', 'DSGN2');
export const CUSTOMER_TOKEN = 'household-owner';
/** Another person (`trade-owner` is the household owner again, under their trade account). */
export const OTHER_CUSTOMER_TOKEN = 'outsider';
export const PDF = new TextEncoder().encode('%PDF-1.7\n% a drawing\n');
export const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function member(
  name: string,
  orgId: string,
  userTail: string,
  role: string,
  permissions: string[],
) {
  PRINCIPALS[name] = {
    kind: 'user',
    userId: ulid('usr', userTail),
    sessionId: `ses_${name}`,
    activeOrg: { id: orgId, kind: 'vendor', role },
    memberships: [{ orgId, kind: 'vendor', role }],
    permissions,
  } as never;
}

member('designer-owner', DESIGNER, 'DSGNOWN1', 'owner', [
  'org:read',
  'org:network:read',
  'org:design:read',
  'org:design:manage',
]);
member('designer-member', DESIGNER, 'DSGNMEM1', 'member', ['org:read', 'org:design:read']);
member('designer-two', DESIGNER_TWO, 'DSGNOWN2', 'owner', [
  'org:read',
  'org:design:read',
  'org:design:manage',
]);

export const principalId = (token: string): string =>
  (PRINCIPALS[token] as { userId: string }).userId;

export interface Answer {
  status: number;
  body: Record<string, unknown>;
}

/** A route as a person calls it; the answer's status and body as the test reads it. */
export function caller(h: () => Harness) {
  return async function call(
    token: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    payload?: unknown,
    key?: string,
  ): Promise<Answer> {
    const res = await h().app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}`, ...(key ? { 'idempotency-key': key } : {}) },
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
    const text = res.body;
    return {
      status: res.statusCode,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  };
}

export const codeOf = (answer: Answer): string | undefined =>
  (answer.body['error'] as { code?: string } | undefined)?.code;

export function designFixtures(h: () => Harness) {
  /** A vendor as Network holds it: verified (by default) with the given trades. */
  async function party(
    orgId: string,
    trades: string[] = ['architecture'],
    options: { status?: 'verified' | 'in_review'; name?: string } = {},
  ) {
    const now = h().clock.now();
    await h()
      .service.db.insert(networkParties)
      .values({
        orgId,
        kind: 'vendor',
        status: options.status ?? 'verified',
        legalName: options.name ?? `Studio ${orgId.slice(-2)}`,
        businessType: 'proprietorship',
        panEnc: createSealer(h().crm.dataKey).seal('ABCDE1234F'),
        panHash: keyedHash(h().crm.hmacKey, `ABCDE1234F${orgId}`),
        gstClassification: 'registered',
        gstin: '29ABCDE1234F1Z5',
        suppliesMaterials: false,
        trades,
        servicePincodes: ['560038'],
        verifiedAt: now,
        payoutStatus: 'activated',
        createdBy: 'usr_ops',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  const setTrades = (orgId: string, trades: string[]) =>
    h().service.db.update(networkParties).set({ trades }).where(eq(networkParties.orgId, orgId));

  /** A setting's value from now on, at a scope (`default` or `party:<org id>`). */
  async function setting(key: string, value: unknown, scope = 'default') {
    h().clock.advance(1_000);
    const from = new Date(h().clock.now().getTime() - 60_000);
    await h()
      .service.db.insert(configValues)
      .values({
        id: newId('cfv'),
        key,
        scope,
        value,
        validFrom: from,
        status: 'active',
        approval: 'one',
        createdBy: 'system',
        createdAt: from,
        activatedBy: 'system',
        activatedAt: from,
      });
    await h().deps.settings.reload();
  }
  const switchOn = (orgId = DESIGNER) => setting('design.work.enabled', true, `party:${orgId}`);

  /** A stored, completed upload, as Media leaves one: its bytes in the bucket and its row. */
  async function stored(
    purpose: string,
    orgId: string,
    contentType = 'application/pdf',
    bytes: Uint8Array = PDF,
  ) {
    const id = newId('med');
    const key = `private/${purpose}/2026/10/${id}`;
    await h().mediaStore.put(key, bytes, contentType);
    const now = h().clock.now();
    await h()
      .service.db.insert(mediaObjects)
      .values({
        id,
        purpose: purpose as never,
        ownerKind: 'org',
        ownerId: orgId,
        storageKey: key,
        contentType,
        sizeBytes: bytes.length,
        status: 'ready',
        expiresAt: new Date(now.getTime() + 14 * 86_400_000),
        createdBy: 'usr_uploader',
        createdAt: now,
        updatedAt: now,
      });
    return id;
  }

  return { party, setTrades, setting, switchOn, stored };
}

export const BRIEF = {
  scope: 'Rebuild our old house on a 30 by 40 plot as a two-storey home.',
  plotAreaSqft: 1200,
  floors: 2,
  rooms: [{ name: 'Bedroom', count: 3 }],
  styles: ['modern'],
  budgetBand: 'INR 80 lakh to 1 crore',
};

export const requestBody = (designerOrgId = DESIGNER) => ({
  designerOrgId,
  title: 'Home on a 30 by 40 plot',
  workKind: 'architecture',
  city: 'Bengaluru',
  brief: BRIEF,
});
