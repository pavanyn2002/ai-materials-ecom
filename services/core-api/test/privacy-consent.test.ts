// A data request keeps the consent it acts under (docs/design/dpdp-loose-ends.md A3): the
// person's account consent with Identity by its id and notice version, or the notice in force when
// they have none; Ops read both on the request; Identity unreachable opens nothing. A file of its
// own because a person may open only ten requests an hour (data-rights.md §4.1).
import { POLICIES } from '@platform/contracts/policies';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { A, B, privacyKit } from './privacy-kit';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const kit = privacyKit(() => h);
const { confirmed, open, path, row, trail, userOf } = kit;
const CONSENT = 'cns_01M4T00000000000000000000A';

describe('the consent a request acts under', () => {
  it('keeps the account consent by id and version, and shows it to Ops only', async () => {
    h.dataRights.consents.known.set(userOf(A).userId, {
      id: CONSENT,
      noticeVersion: '2026-09-v2',
    });
    confirmed(A);
    const made = await open(A, 'erasure');
    expect(made.response.status).toBe(201);
    const id = made.data!.id;
    expect(await row(id)).toMatchObject({ consentId: CONSENT, noticeVersion: '2026-09-v2' });
    // The person's own view does not carry it; Ops' does.
    expect(made.data).not.toHaveProperty('consentId');
    const detail = await h
      .client('staff-privacy-reader')
      .GET('/admin/data-requests/{id}', path(id));
    expect(detail.data?.request).toMatchObject({ consentId: CONSENT, noticeVersion: '2026-09-v2' });
    // The audit row names the consent by id and version, nothing more.
    const [created] = await trail(id);
    expect(created?.after).toMatchObject({ consentId: CONSENT, noticeVersion: '2026-09-v2' });
  });

  it('records the notice in force when the person has no consent record', async () => {
    confirmed(B);
    const id = (await open(B, 'export')).data!.id;
    expect(await row(id)).toMatchObject({
      consentId: null,
      noticeVersion: POLICIES.privacy.version,
    });
  });

  it('opens nothing while Identity cannot say, and asks to try again', async () => {
    h.dataRights.consents.down = true;
    confirmed(A);
    const refused = await open(A, 'export');
    expect(refused.response.status).toBe(503);
    expect(refused.error?.error.code).toBe('CONSENT_UNAVAILABLE');
    h.dataRights.consents.down = false;
    expect((await open(A, 'export')).response.status).toBe(201);
  });
});
