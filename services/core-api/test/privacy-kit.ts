// Shared helpers of the data-rights tests (docs/design/data-rights.md §8): people A and B, their
// step-ups, requests, the job, the audit trail, the fake services' data and the bundle workers
// would make. Split across files because a person may open only ten requests an hour (§4.1).
import { createHash } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { coreModules } from '../src/app';
import { auditLog, mediaObjects, privacyRequests } from './schema';
import { PRINCIPALS, type Harness } from './harness';

export const MINUTE = 60_000;
export const DAY = 86_400_000;
/** Person A and person B, signed in on the web. */
export const A = 'household-owner';
export const B = 'outsider';
export const PHONE_A = '+919900000101';
export const PHONE_B = '+919900000202';

export function privacyKit(get: () => Harness) {
  const userOf = (token: string) => {
    const principal = PRINCIPALS[token];
    if (!principal || principal.kind !== 'user') throw new Error(`${token} is not a user`);
    return principal;
  };

  const confirmed = (token: string, minutesAgo = 1) =>
    get().dataRights.stepUps.set(
      userOf(token).sessionId,
      new Date(get().clock.now().getTime() - minutesAgo * MINUTE),
    );
  const open = (token: string, kind: 'export' | 'erasure') =>
    get().client(token).POST('/v1/me/data-requests', { body: { kind } });
  const path = (id: string) => ({ params: { path: { id } } });
  const runner = () => coreModules(get().deps).privacyRunner;
  const run = async () => {
    while ((await runner().process()) > 0);
  };
  const row = async (id: string) =>
    (await get().service.db.select().from(privacyRequests).where(eq(privacyRequests.id, id)))[0]!;
  const trail = async (id: string) =>
    get()
      .service.db.select()
      .from(auditLog)
      .where(and(eq(auditLog.aggregateType, 'data_request'), eq(auditLog.aggregateId, id)))
      .orderBy(asc(auditLog.createdAt));

  /** Both people's data in the fake services, A's and B's phones told apart. */
  function seedServices() {
    const { identity, payments, comms } = get().dataRights.services;
    for (const [token, phone] of [
      [A, PHONE_A],
      [B, PHONE_B],
    ] as const) {
      const userId = userOf(token).userId;
      identity.records.set(userId, { profile: [{ id: userId }], contacts: [{ value: phone }] });
      payments.records.set(userId, { holds: [{ customerRef: userId, amountPaise: '118000' }] });
      comms.records.set(userId, { preferences: [{ userId, channel: 'sms' }] });
    }
  }

  /** Plays workers: zips nothing real, stores the bundle and records it (data-rights.md §5). */
  async function bundleMade(requestId: string) {
    const { bundleMediaId } = await row(requestId);
    const [media] = await get()
      .service.db.select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, bundleMediaId!));
    const bytes = new TextEncoder().encode(`PK zip of ${requestId}`);
    get().mediaStore.upload(media!.storageKey, bytes, 'application/zip');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const recorded = await get()
      .client('svc-workers')
      .POST('/internal/documents/{mediaId}/rendered', {
        params: { path: { mediaId: media!.id } },
        body: { sha256 },
      });
    expect(recorded.response.status).toBe(200);
  }

  return { confirmed, open, path, runner, run, row, trail, userOf, seedServices, bundleMade };
}
