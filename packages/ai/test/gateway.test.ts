import { fixedClock } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createAiGateway,
  definePrompt,
  findPersonalData,
  memoryAiStore,
  mockAiProvider,
  MOCK_MODEL,
  SHARED_RULES,
  timedOut,
  type AiCaller,
  type AiProviderRequest,
} from '../src';

const NOW = new Date('2026-10-18T10:00:00.000Z');
const CALLER: AiCaller = { orgKey: 'org_01M4T00000000000000000000A', actorRef: 'usr_1' };

const summary = definePrompt({
  purpose: 'test_summary',
  version: '2026-10-18.1',
  description: 'Summarises a note',
  effort: 'low',
  maxTokens: 1000,
  defaultDailyQuota: 3,
  system: 'Summarise the note in one sentence.',
  render: (input: { customer: string; note: string }) => [
    { kind: 'text', label: 'note', text: input.note },
  ],
  names: (input) => [input.customer],
  output: z.object({ summary: z.string().min(1).max(200) }),
  mock: (input) => ({ summary: `About ${input.note.length} characters.` }),
  sample: {
    customer: 'Asha Rao',
    note: 'Asha Rao (asha.rao@example.com, +91 98450 12345) wants the bathroom retiled.',
  },
});

function setup() {
  const provider = mockAiProvider();
  const store = memoryAiStore();
  const errors: string[] = [];
  const gateway = createAiGateway({
    provider,
    store,
    clock: fixedClock(NOW),
    prompts: [summary],
    onError: (_error, purpose, stage) => errors.push(`${purpose}:${stage}`),
  });
  return { provider, store, gateway, errors };
}

const textOf = (request: AiProviderRequest) =>
  request.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('\n');

describe('the AI gateway', () => {
  it('returns a validated draft labelled with its model and prompt version (G3, G5)', async () => {
    const { gateway, store } = setup();
    const result = await gateway.draft(summary, summary.sample, CALLER);
    expect(result).toEqual({
      ok: true,
      draft: { summary: expect.stringMatching(/^About \d+ characters\.$/) },
      meta: {
        aiGenerated: true,
        purpose: 'test_summary',
        promptVersion: '2026-10-18.1',
        model: MOCK_MODEL,
        callId: expect.stringMatching(/^aic_/),
      },
    });
    expect(store.calls).toHaveLength(1);
    expect(store.calls[0]).toMatchObject({ outcome: 'ok', provider: 'mock', model: MOCK_MODEL });
  });

  it('asks with the model, effort and output ceiling in force for the purpose (S3 settings)', async () => {
    const provider = mockAiProvider();
    const tuned = createAiGateway({
      provider,
      store: memoryAiStore(),
      clock: fixedClock(NOW),
      prompts: [summary],
      tuning: (purpose) =>
        purpose === 'test_summary'
          ? { model: 'claude-sonnet-5-5', effort: 'high', maxTokens: 1500 }
          : {},
    });
    await tuned.draft(summary, summary.sample, CALLER);
    expect(provider.requests[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      effort: 'high',
      maxTokens: 1500,
    });
    const { provider: plain, gateway } = setup();
    await gateway.draft(summary, summary.sample, CALLER);
    expect(plain.requests[0]).toMatchObject({ effort: 'low', maxTokens: 1000 });
    expect(plain.requests[0]).not.toHaveProperty('model');
  });

  it('sends no personal data and wraps the shared rules ahead of the task (G2)', async () => {
    const { gateway, provider } = setup();
    await gateway.draft(summary, summary.sample, CALLER);
    const request = provider.requests[0]!;
    expect(findPersonalData(textOf(request))).toEqual([]);
    expect(textOf(request)).not.toContain('Asha');
    expect(textOf(request)).toContain('[name] ([email], [phone]) wants the bathroom retiled.');
    expect(request.system.startsWith(SHARED_RULES)).toBe(true);
    expect(request.system).toContain('Summarise the note');
    expect(request).toMatchObject({ effort: 'low', maxTokens: 1000 });
    expect(request.jsonSchema).toMatchObject({ type: 'object', additionalProperties: false });
  });

  it('keeps the log free of the input and output (G4)', async () => {
    const { gateway, store } = setup();
    await gateway.draft(summary, summary.sample, CALLER);
    const logged = JSON.stringify(store.calls);
    expect(logged).not.toContain('bathroom');
    expect(logged).not.toContain('About');
  });

  it('answers disabled without calling the provider when Ops switch a purpose off', async () => {
    const { gateway, store, provider } = setup();
    store.set('test_summary', { enabled: false, dailyQuota: 10 });
    const result = await gateway.draft(summary, summary.sample, CALLER);
    expect(result).toEqual({ ok: false, reason: 'disabled', callId: expect.any(String) });
    expect(provider.requests).toHaveLength(0);
    expect(store.calls.map((c) => c.outcome)).toEqual(['disabled']);
  });

  it('never passes the daily quota, even for calls made at once (G1)', async () => {
    const { gateway, store, provider } = setup();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => gateway.draft(summary, summary.sample, CALLER)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok && r.reason === 'quota')).toHaveLength(5);
    expect(provider.requests).toHaveLength(3);
    expect(store.used('test_summary', CALLER.orgKey, '2026-10-18')).toBe(3);
    // Another organisation has its own count.
    const other = await gateway.draft(summary, summary.sample, { ...CALLER, orgKey: 'org_other' });
    expect(other.ok).toBe(true);
  });

  it('follows the quota Ops set over the prompt default', async () => {
    const { gateway, store } = setup();
    store.set('test_summary', { enabled: true, dailyQuota: 1 });
    expect((await gateway.draft(summary, summary.sample, CALLER)).ok).toBe(true);
    expect(await gateway.draft(summary, summary.sample, CALLER)).toMatchObject({ reason: 'quota' });
  });

  it.each([
    ['refuse', 'refused', 'refused'],
    ['invalid', 'invalid_output', 'invalid_output'],
    // Cut short by the output ceiling: the caller sees invalid output, the log says why.
    ['truncate', 'invalid_output', 'max_tokens'],
    ['fail', 'failed', 'failed'],
  ] as const)(
    'answers %s from the provider as %s, never throwing (G6)',
    async (fault, reason, logged) => {
      const { gateway, provider, store, errors } = setup();
      provider.inject(fault);
      const result = await gateway.draft(summary, summary.sample, CALLER);
      expect(result).toEqual({ ok: false, reason, callId: expect.any(String) });
      expect(store.calls.at(-1)?.outcome).toBe(logged);
      expect(errors).toEqual(fault === 'fail' ? ['test_summary:provider'] : []);
      // A call that reached no model gives its unit back; a model's answer, even unusable, spends it.
      expect(store.used('test_summary', CALLER.orgKey, '2026-10-18')).toBe(
        fault === 'fail' ? 0 : 1,
      );
    },
  );

  it.each([
    [
      'a timeout',
      Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }),
    ],
    [
      'an abort',
      new Error('aborted', { cause: Object.assign(new Error('x'), { name: 'AbortError' }) }),
    ],
  ])(
    'keeps the unit when the provider fails with %s: the model may have answered (R2-70, AI-1)',
    async (_kind, error) => {
      const store = memoryAiStore();
      const gateway = createAiGateway({
        provider: { name: 'mock', complete: () => Promise.reject(error) },
        store,
        clock: fixedClock(NOW),
        prompts: [summary],
      });
      for (let n = 1; n <= 3; n += 1) {
        expect(await gateway.draft(summary, summary.sample, CALLER)).toMatchObject({
          reason: 'failed',
        });
      }
      expect(store.used('test_summary', CALLER.orgKey, '2026-10-18')).toBe(3);
      // The day's quota of three is spent: the fourth is refused before any provider call.
      expect(await gateway.draft(summary, summary.sample, CALLER)).toMatchObject({
        reason: 'quota',
      });
    },
  );

  it('tells a timeout from a refused connection', () => {
    expect(timedOut(Object.assign(new Error('x'), { name: 'APIConnectionTimeoutError' }))).toBe(
      true,
    );
    expect(timedOut(new Error('connect ECONNREFUSED 127.0.0.1:443'))).toBe(false);
    expect(timedOut('timeout')).toBe(false);
  });

  it('answers failed, giving the unit back, when the prompt cannot build its input', async () => {
    const provider = mockAiProvider();
    const store = memoryAiStore();
    const errors: string[] = [];
    const broken = definePrompt({
      ...summary,
      render: () => {
        throw new Error('bad input');
      },
    });
    const gateway = createAiGateway({
      provider,
      store,
      clock: fixedClock(NOW),
      prompts: [broken],
      onError: (_error, purpose, stage) => errors.push(`${purpose}:${stage}`),
    });
    expect(await gateway.draft(broken, broken.sample, CALLER)).toMatchObject({ reason: 'failed' });
    expect(provider.requests).toHaveLength(0);
    expect(store.used('test_summary', CALLER.orgKey, '2026-10-18')).toBe(0);
    expect(errors).toEqual(['test_summary:render']);
  });

  it('keeps the draft when the call log cannot be written', async () => {
    const provider = mockAiProvider();
    const store = memoryAiStore();
    const errors: string[] = [];
    const gateway = createAiGateway({
      provider,
      store: {
        ...store,
        settings: store.settings,
        consume: store.consume,
        giveBack: store.giveBack,
        log: () => Promise.reject(new Error('database down')),
      },
      clock: fixedClock(NOW),
      prompts: [summary],
      onError: (_error, purpose, stage) => errors.push(`${purpose}:${stage}`),
    });
    expect((await gateway.draft(summary, summary.sample, CALLER)).ok).toBe(true);
    expect(errors).toEqual(['test_summary:log']);
  });

  it('refuses output that is JSON but breaks a constraint the provider cannot enforce', async () => {
    const provider = mockAiProvider();
    const store = memoryAiStore();
    const long = definePrompt({ ...summary, mock: () => ({ summary: 'x'.repeat(201) }) });
    const gateway = createAiGateway({ provider, store, clock: fixedClock(NOW), prompts: [long] });
    expect(await gateway.draft(long, long.sample, CALLER)).toMatchObject({
      reason: 'invalid_output',
    });
  });

  it('lists its prompts and their effective settings', async () => {
    const { gateway, store } = setup();
    expect([...gateway.prompts.keys()]).toEqual(['test_summary']);
    expect(await gateway.settings('test_summary')).toEqual({ enabled: true, dailyQuota: 3 });
    store.set('test_summary', { enabled: false, dailyQuota: 7 });
    expect(await gateway.settings('test_summary')).toEqual({ enabled: false, dailyQuota: 7 });
    await expect(gateway.settings('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a prompt it was not given, and bad or repeated purposes at start', async () => {
    const { gateway } = setup();
    const stranger = definePrompt({ ...summary });
    await expect(gateway.draft(stranger, stranger.sample, CALLER)).rejects.toThrow(
      /not registered/,
    );
    const base = { provider: mockAiProvider(), store: memoryAiStore(), clock: fixedClock(NOW) };
    expect(() =>
      createAiGateway({ ...base, prompts: [definePrompt({ ...summary, purpose: 'Bad-Name' })] }),
    ).toThrow(/snake_case/);
    expect(() => createAiGateway({ ...base, prompts: [summary, summary] })).toThrow(/twice/);
  });

  it('passes images through untouched and labelled', async () => {
    const provider = mockAiProvider();
    const photo = definePrompt({
      ...summary,
      purpose: 'test_photo',
      render: (input: { customer: string; note: string }) => [
        { kind: 'text', label: 'note', text: input.note },
        { kind: 'image', label: 'site_photo', image: { mediaType: 'image/jpeg', base64: 'AAAA' } },
      ],
    });
    const gateway = createAiGateway({
      provider,
      store: memoryAiStore(),
      clock: fixedClock(NOW),
      prompts: [photo],
    });
    await gateway.draft(photo, photo.sample, CALLER);
    expect(provider.requests[0]!.parts[1]).toEqual({
      kind: 'image',
      label: 'site_photo',
      image: { mediaType: 'image/jpeg', base64: 'AAAA' },
    });
  });
});
