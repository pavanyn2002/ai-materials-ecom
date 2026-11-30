// The shipped defaults (TF-10) through the register's own routes: the choices package imports as
// drafts with nothing in force, is refused to its importer (it holds two-person settings) and is
// activated by a second person, after which vendors may reply to reviews and each service line
// requires its licences (TC-06); the TDS rule pack imports as a draft and is activated by a second
// person: since TC-02 the Income-tax Act 2025's mapping is also the shipped one (migration 0159),
// so every row imports unchanged and the register keeps printing the 2025 Act's section and forms
// (Q-G2, CA to confirm).
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  HEAD_ACT,
  TDS_CERTIFICATE_FORM_LABEL,
  TDS_RETURN_FORM_LABEL,
  TDS_SECTION_LABEL,
} from '../src/modules/pricing';
import { LICENCES_REQUIRED } from '../src/modules/network';
import { REVIEW_REPLIES } from '../src/modules/reviews';
import { startHarness, type Harness } from './harness';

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

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const IMPORTER = 'staff-choices';
const SECOND = 'staff-choices-second';

interface Entry {
  id: string;
  kind: string;
  key: string;
  change: string;
  problems: string[];
  draft: { id: string; status: string } | null;
}
interface ImportOut {
  id: string;
  status: string;
  entries: Entry[];
  error?: { code: string };
}

async function call<T>(token: string, method: 'GET' | 'POST', url: string, payload?: object) {
  const res = await h.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return { status: res.statusCode, body: res.json() as T };
}

describe('the choices package (config-packages/default-choices.json)', () => {
  it('imports as drafts and, once a second person activates it, turns vendors’ replies on', async () => {
    const content = read('config-packages/default-choices.json');
    const imported = await call<ImportOut>(IMPORTER, 'POST', '/admin/customise/packages', {
      content,
    });
    expect(imported.status, JSON.stringify(imported.body.error)).toBe(201);
    expect(imported.body.entries.filter((e) => e.problems.length > 0)).toEqual([]);
    expect(imported.body.entries.map((e) => [e.key, e.change])).toEqual(
      (JSON.parse(content) as { items: { key: string }[] }).items.map((i) => [i.key, 'new']),
    );

    let view = imported.body;
    for (const entry of imported.body.entries) {
      const accepted = await call<ImportOut>(
        IMPORTER,
        'POST',
        `/admin/customise/packages/${view.id}/entries/${entry.id}/accept`,
        {},
      );
      expect(accepted.status, `${entry.key} ${JSON.stringify(accepted.body.error)}`).toBe(200);
      view = accepted.body;
    }
    expect(view.entries.every((e) => e.draft?.status === 'draft')).toBe(true);
    // Drafts only: replies stay off until the import is activated.
    expect(h.deps.settings.at(REVIEW_REPLIES)).toBe(false);

    const own = await call<ImportOut>(
      IMPORTER,
      'POST',
      `/admin/customise/packages/${view.id}/activate`,
    );
    expect(own.status).toBe(403);
    expect(own.body.error?.code).toBe('SECOND_PERSON_REQUIRED');
    const done = await call<ImportOut>(
      SECOND,
      'POST',
      `/admin/customise/packages/${view.id}/activate`,
    );
    expect(done.status, JSON.stringify(done.body.error)).toBe(200);
    expect(done.body.status).toBe('activated');
    expect(done.body.entries.filter((e) => e.change !== 'unchanged')).toEqual([]);

    await h.deps.settings.reload();
    expect(h.deps.settings.at(REVIEW_REPLIES)).toBe(true);
    // TC-06: property sales need the vendor's RERA agent registration; other lines none.
    expect(h.deps.settings.at(LICENCES_REQUIRED, undefined, 'service:property_sale')).toEqual([
      'rera_agent',
    ]);
    expect(h.deps.settings.at(LICENCES_REQUIRED, undefined, 'service:facility_management')).toEqual(
      ['psara', 'insurance'],
    );
    expect(h.deps.settings.at(LICENCES_REQUIRED, undefined, 'service:tiling')).toEqual([]);
  });
});

describe('the TDS rule pack (rule-packs/IN/IN-DEFAULTS-FY2026-27.json, Q-G2)', () => {
  const finance = () => h.client('staff-settings-second');
  const secondFinance = () => h.client('staff-tax-second');
  type PackOut = {
    id: string;
    status: string;
    rows: { id: string; key: string; scope: string; change: string }[];
    cases: { name: string; pass: boolean }[];
  };

  it('imports as a draft onto the shipped 2025-Act mapping, nothing to change, and activates', async () => {
    const imported = (await finance().POST('/admin/settings/packs', {
      body: { content: read('rule-packs/IN/IN-DEFAULTS-FY2026-27.json') },
    })) as unknown as { data?: PackOut; error?: unknown; response: Response };
    expect(imported.response.status, JSON.stringify(imported.error)).toBe(201);
    const pack = imported.data!;
    expect(pack.status).toBe('draft');
    // The rates repeat the seeded values; the 2025 Act's names are exactly migration 0159's rows
    // from 1 April 2026 (TC-02), already on the register, so the system excludes them.
    expect(pack.rows.map((r) => [r.key, r.change])).toEqual([
      ['tax.tds.ecommerce.rate_bps', 'unchanged'],
      ['tax.tds.ecommerce.no_pan_rate_bps', 'unchanged'],
      ['tax.tds.ecommerce.exemption_ceiling_paise', 'unchanged'],
      ['tax.tds.ecommerce.section_label', 'present'],
      ['tax.withholding.act', 'present'],
      ['tax.tds.ecommerce.return_form_label', 'present'],
      ['tax.tds.ecommerce.certificate_form_label', 'present'],
    ]);
    const later = new Date('2027-03-15T06:30:00Z');
    const before = new Date('2026-03-15T06:30:00Z');
    // The 1961 Act's mapping stays on documents dated before the 2025 Act.
    expect(h.deps.settings.at(TDS_SECTION_LABEL, before)).toBe('194-O');
    expect(h.deps.settings.at(TDS_RETURN_FORM_LABEL, before)).toBe('Form 26Q');
    expect(h.deps.settings.at(TDS_CERTIFICATE_FORM_LABEL, before)).toBe('Form 16A');
    expect(h.deps.settings.at(HEAD_ACT, before, 'head:ECOM_TDS')).toBe('Income-tax Act, 1961');

    for (const row of pack.rows.filter((r) => r.change !== 'present')) {
      const decided = await finance().POST('/admin/settings/packs/{id}/rows/{rowId}/decision', {
        params: { path: { id: pack.id, rowId: row.id } },
        body: { decision: 'accept' },
      });
      expect(decided.response.status).toBe(200);
    }
    const reviewed = (await finance().POST('/admin/settings/packs/{id}/review', {
      params: { path: { id: pack.id } },
    } as never)) as unknown as { data?: PackOut; error?: unknown; response: Response };
    expect(reviewed.response.status, JSON.stringify(reviewed.error)).toBe(200);
    expect(reviewed.data!.cases.every((c) => c.pass)).toBe(true);
    const active = (await secondFinance().POST('/admin/settings/packs/{id}/activate', {
      params: { path: { id: pack.id } },
      body: { acceptLateStart: true },
    } as never)) as unknown as { data?: PackOut; error?: unknown; response: Response };
    expect(active.response.status, JSON.stringify(active.error)).toBe(200);

    await h.deps.settings.reload();
    expect(h.deps.settings.at(TDS_SECTION_LABEL, later)).toBe('s.393(1) Table Sl. 8(v) (ex 194-O)');
    expect(h.deps.settings.at(HEAD_ACT, later, 'head:ECOM_TDS')).toBe('Income-tax Act, 2025');
    expect(h.deps.settings.at(TDS_RETURN_FORM_LABEL, later)).toBe('Form 140');
    expect(h.deps.settings.at(TDS_CERTIFICATE_FORM_LABEL, later)).toBe('Form 131');
  });
});
