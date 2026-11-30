// The AI gateway inside core-api (docs/design/ai-gateway.md §8): the quota against Postgres under
// concurrent calls (G1), the log without content (G4), Ops' settings with authz and audit, and
// the sweep.
import { findPersonalData } from '@platform/ai';
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import type { Permission } from '@platform/authz';
import { AI_CALLS_RETENTION, AI_MODEL, aiCalls, aiQuotaUsage, createAi } from '../src/modules/ai';
import { shippedSettings } from '../src/modules/settings';
import { TEST_NOTE_PROMPT } from './ai-fixtures';
import { ORG_A, ORG_B, startHarness, type Harness } from './harness';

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

const gateway = () => coreModules(h.deps).ai.gateway;
const caller = (orgKey = ORG_A) => ({ orgKey, actorRef: 'usr_vendor' });
const draft = (orgKey?: string) =>
  gateway().draft(TEST_NOTE_PROMPT, TEST_NOTE_PROMPT.sample, caller(orgKey));
/** Two staff who may set the AI keys and activate each other's values. */
const EDITORS = ['usr_ai_editor_a', 'usr_ai_editor_b'].map((id) => ({
  id,
  permissions: ['ai:manage', 'config:manage', 'config:activate'] as Permission[],
}));
const setTwoPerson = async (key: string, value: unknown, scope?: string) => {
  const row = await h.deps.settings.create(key, { value, scope }, EDITORS[0]!);
  await h.deps.settings.activate(row.id, EDITORS[1]!);
};

describe('drafting through the gateway', () => {
  it('returns a labelled draft and logs the call without its content (G4, G5)', async () => {
    const result = await draft();
    expect(result).toMatchObject({
      ok: true,
      draft: { summary: expect.stringContaining('characters') },
      meta: { aiGenerated: true, purpose: 'test_note_summary', promptVersion: '2026-10-18.1' },
    });
    const rows = await h.service.db.select().from(aiCalls);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'ok', orgKey: ORG_A, provider: 'mock' });
    expect(JSON.stringify(rows)).not.toMatch(/quote|characters|Ravi/);
    const sent = h.ai.requests[0]!.parts.map((p) => (p.kind === 'text' ? p.text : '')).join();
    expect(findPersonalData(sent)).toEqual([]);
    expect(sent).not.toContain('Ravi');
  });

  it('never passes the daily quota, even for calls made at once (G1)', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => draft()));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok && r.reason === 'quota')).toHaveLength(8);
    const [usage] = await h.service.db.select().from(aiQuotaUsage);
    expect(usage).toMatchObject({ purpose: 'test_note_summary', orgKey: ORG_A, used: 2 });
    expect((await draft(ORG_B)).ok).toBe(true);
    // A new IST day starts a new count.
    h.clock.advance(24 * 3_600_000);
    expect((await draft()).ok).toBe(true);
  });

  it('asks with the model the register holds for the purpose, one on the list (S3)', async () => {
    await setTwoPerson(AI_MODEL.key, 'claude-sonnet-5-5', 'purpose:test_note_summary');
    expect((await draft()).ok).toBe(true);
    // A prompt the register has no effort or ceiling for keeps its own.
    expect(h.ai.requests[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      effort: TEST_NOTE_PROMPT.effort,
      maxTokens: TEST_NOTE_PROMPT.maxTokens,
    });
    await expect(
      h.deps.settings.create(AI_MODEL.key, { value: 'claude-unknown-1' }, EDITORS[0]!),
    ).rejects.toMatchObject({ code: 'SETTING_INVALID' });
  });

  it('logs a draft cut short by its output ceiling apart, counted for Ops as invalid output', async () => {
    h.ai.inject('truncate');
    expect(await draft()).toMatchObject({ ok: false, reason: 'invalid_output' });
    const [row] = await h.service.db.select().from(aiCalls);
    expect(row?.outcome).toBe('max_tokens');
    const { data } = await h.client('staff-admin').GET('/admin/ai/purposes');
    expect(data?.items.find((i) => i.purpose === 'test_note_summary')?.today).toMatchObject({
      invalid_output: 1,
    });
  });

  it('answers failed when the provider is down, and the manual path is untouched', async () => {
    h.ai.inject('fail');
    expect(await draft()).toMatchObject({ ok: false, reason: 'failed' });
    const [row] = await h.service.db.select().from(aiCalls);
    expect(row?.outcome).toBe('failed');
    // A call that reached no model does not use up the day (the row goes with its last unit).
    expect(await h.service.db.select().from(aiQuotaUsage)).toEqual([]);
    expect((await draft()).ok).toBe(true);
    h.ai.inject('fail');
    await draft();
    const [usage] = await h.service.db.select().from(aiQuotaUsage);
    expect(usage?.used).toBe(1);
  });
});

describe("Ops' AI settings", () => {
  it('needs ai:read to read and ai:manage to change', async () => {
    expect((await h.client().GET('/admin/ai/purposes')).response.status).toBe(401);
    expect((await h.client('staff-support').GET('/admin/ai/purposes')).response.status).toBe(403);
    expect((await h.client('org-owner').GET('/admin/ai/purposes')).response.status).toBe(403);
    const ops = await h.client('staff-ops').GET('/admin/ai/purposes');
    expect(ops.response.status).toBe(200);
    const denied = await h.client('staff-ops').PUT('/admin/ai/purposes/{purpose}', {
      params: { path: { purpose: 'test_note_summary' } },
      body: { enabled: false, dailyQuota: 5 },
    });
    expect(denied.response.status).toBe(403);
  });

  it('lists purposes with defaults and the calls of today and the week', async () => {
    await draft();
    h.ai.inject('refuse');
    await draft();
    const { data } = await h.client('staff-admin').GET('/admin/ai/purposes');
    expect(data?.items.filter((i) => i.purpose === 'test_note_summary')).toEqual([
      {
        purpose: 'test_note_summary',
        description: 'Summarises a note (tests only)',
        promptVersion: '2026-10-18.1',
        effort: 'low',
        available: true,
        enabled: true,
        dailyQuota: 2,
        defaultDailyQuota: 2,
        version: null,
        today: { ok: 1, refused: 1, invalid_output: 0, failed: 0, quota: 0, disabled: 0 },
        lastSevenDays: { ok: 1, refused: 1, invalid_output: 0, failed: 0, quota: 0, disabled: 0 },
      },
    ]);
  });

  it('switches a purpose off at once, with an audit row, and refuses a stale change', async () => {
    const admin = h.client('staff-admin');
    const path = { params: { path: { purpose: 'test_note_summary' } } };
    const off = await admin.PUT('/admin/ai/purposes/{purpose}', {
      ...path,
      body: { enabled: false, dailyQuota: 10, version: 0 },
    });
    expect(off.response.status).toBe(200);
    expect(off.data).toMatchObject({ enabled: false, dailyQuota: 10, version: 1 });
    expect(await draft()).toMatchObject({ ok: false, reason: 'disabled' });
    expect(h.ai.requests).toHaveLength(0);

    const stale = await admin.PUT('/admin/ai/purposes/{purpose}', {
      ...path,
      body: { enabled: true, dailyQuota: 10, version: 0 },
    });
    expect(stale.response.status).toBe(409);
    const on = await admin.PUT('/admin/ai/purposes/{purpose}', {
      ...path,
      body: { enabled: true, dailyQuota: 3, version: 1 },
    });
    expect(on.data).toMatchObject({ enabled: true, dailyQuota: 3, version: 2 });
    expect((await draft()).ok).toBe(true);

    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'ai.purpose.updated'));
    expect(audits.map((a) => [a.before, a.after])).toEqual([
      [
        { enabled: true, dailyQuota: 2 },
        { enabled: false, dailyQuota: 10 },
      ],
      [
        { enabled: false, dailyQuota: 10 },
        { enabled: true, dailyQuota: 3 },
      ],
    ]);
  });

  it('answers one of two first saves made at once with 409, never 500', async () => {
    const save = (dailyQuota: number) =>
      h.client('staff-admin').PUT('/admin/ai/purposes/{purpose}', {
        params: { path: { purpose: 'test_note_summary' } },
        body: { enabled: true, dailyQuota, version: 0 },
      });
    const statuses = (await Promise.all([save(5), save(6)])).map((r) => r.response.status).sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('answers 404 for an unknown purpose and 400 for a quota out of range', async () => {
    const admin = h.client('staff-admin');
    const unknown = await admin.PUT('/admin/ai/purposes/{purpose}', {
      params: { path: { purpose: 'no_such_thing' } },
      body: { enabled: false, dailyQuota: 1 },
    });
    expect(unknown.response.status).toBe(404);
    const range = await admin.PUT('/admin/ai/purposes/{purpose}', {
      params: { path: { purpose: 'test_note_summary' } },
      body: { enabled: true, dailyQuota: 100_001 },
    });
    expect(range.response.status).toBe(400);
  });
});

describe('the AI sweep', () => {
  it('deletes counters past a month and calls past 180 days', async () => {
    await draft();
    h.clock.advance(40 * 86_400_000);
    await draft();
    expect(await coreModules(h.deps).ai.sweep()).toBe(1);
    expect(await h.service.db.select().from(aiQuotaUsage)).toHaveLength(1);
    expect(await h.service.db.select().from(aiCalls)).toHaveLength(2);
    h.clock.advance(150 * 86_400_000);
    expect(await coreModules(h.deps).ai.sweep()).toBe(2);
    expect(await h.service.db.select().from(aiCalls)).toHaveLength(1);
  });

  it('keeps calls for the retention on the register, and deletes nothing when it cannot read it', async () => {
    await draft();
    h.clock.advance(40 * 86_400_000);
    await setTwoPerson(AI_CALLS_RETENTION.key, 30);
    const down = createAi({
      db: h.service.db,
      clock: h.clock,
      provider: null,
      prompts: [TEST_NOTE_PROMPT],
      settings: { ...shippedSettings, refsIn: () => Promise.reject(new Error('register down')) },
    });
    await expect(down.sweep()).rejects.toThrow('register down');
    expect(await h.service.db.select().from(aiCalls)).toHaveLength(1);
    expect(await h.service.db.select().from(aiQuotaUsage)).toHaveLength(1);
    expect(await coreModules(h.deps).ai.sweep()).toBe(2);
    expect(await h.service.db.select().from(aiCalls)).toHaveLength(0);
  });
});

describe('AI switched off for the service', () => {
  it('answers disabled for every purpose without a provider', async () => {
    const off = createAi({
      db: h.service.db,
      clock: h.clock,
      provider: null,
      prompts: [TEST_NOTE_PROMPT],
    });
    expect(
      await off.gateway.draft(TEST_NOTE_PROMPT, TEST_NOTE_PROMPT.sample, caller()),
    ).toMatchObject({ ok: false, reason: 'disabled' });
    expect(h.ai.requests).toHaveLength(0);
    // Ops' screen still lists the purpose, and says it is unavailable here.
    expect((await off.purposes())[0]).toMatchObject({
      purpose: 'test_note_summary',
      available: false,
    });
  });
});
