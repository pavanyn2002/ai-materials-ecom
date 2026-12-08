// Staging as the sandbox, its rules without a database (docs/design/adaptability.md §10.4, R3-39):
// the fixed-clock hook refused outside staging, to all but staff with config:read, and to writes;
// the demo seed refused in production and made of synthetic data only; who made an item; and
// `pnpm config:*`'s arguments, offline diff, promotion that never activates and refresh that
// never activates in production (fetch injected, no network).
import { DEMO_CONSULT_HOURS, hoursProblems, seedConsultCalendar } from '../src/modules/scheduling';
import type { Principal } from '@platform/authz';
import { AppError, fixedClock, wallTime } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  addressProblem,
  canonical,
  diffPackages,
  EXIT,
  fieldChanges,
  parseCli,
  readPackage,
  runCli,
  type CliIo,
  type PackageFile,
} from '../scripts/config-kit';
import { loadConfig } from '../src/config';
import { madeByHand, provenanceOf } from '../src/modules/customise';
import {
  DEMO_EMAIL_DOMAIN,
  demoLeads,
  demoSeedParts,
  demoSeedRefusal,
  generator,
  MAX_DEMO_LEADS,
} from '../src/seed-demo-data';
import {
  clockShiftOf,
  createStagingClock,
  installStagingClockHook,
  MAX_CLOCK_SHIFT_MS,
  MOVABLE_PREVIEWS,
  type ClockShift,
} from '../src/staging-clock';

const NOW = new Date('2026-10-27T06:00:00.000Z');
const staff = (permissions: string[]): Principal =>
  ({
    kind: 'staff',
    userId: 'usr_01M4T00000000000000000STAFF',
    sessionId: 'ses_staff',
    roles: ['admin'],
    permissions,
  }) as unknown as Principal;
const customer = {
  kind: 'user',
  userId: 'usr_01M4T0000000000000CUSTOMER',
  sessionId: 'ses_customer',
  permissions: ['config:read'],
} as unknown as Principal;

const shift = (over: Partial<Parameters<typeof clockShiftOf>[0]>): ClockShift | null =>
  clockShiftOf({
    header: '2026-12-01T00:00:00.000+05:30',
    hookOn: true,
    method: 'GET',
    route: '/admin/settings',
    principal: staff(['config:read']),
    now: NOW,
    ...over,
  });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? `${error.status} ${error.code}` : String(error);
  }
  return 'no error';
};

describe('the fixed-clock hook (§10.4, ADR-0021)', () => {
  it('moves a staff read to the instant named', () => {
    const moved = shift({})!;
    expect(moved.at.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(moved.offsetMs).toBe(moved.at.getTime() - NOW.getTime());
    expect(shift({ header: undefined })).toBeNull();
  });

  it('is refused without the hook: production never runs at another time', () => {
    expect(codeOf(() => shift({ hookOn: false }))).toBe('400 CLOCK_HOOK_OFF');
    // Wiring that passes the hook to production fails before any route exists.
    const hook = createStagingClock(fixedClock(NOW));
    expect(() => installStagingClockHook({} as never, hook, 'production')).toThrow(/staging only/);
  });

  it('is refused to anyone but staff with config:read', () => {
    expect(codeOf(() => shift({ principal: null }))).toBe('403 FORBIDDEN');
    expect(codeOf(() => shift({ principal: customer }))).toBe('403 FORBIDDEN');
    expect(codeOf(() => shift({ principal: staff([]) }))).toBe('403 FORBIDDEN');
    expect(codeOf(() => shift({ principal: staff(['config:manage']) }))).toBe('403 FORBIDDEN');
    expect(shift({ method: 'HEAD' })?.offsetMs).toBeGreaterThan(0);
  });

  it('only reads: a write at a moved time is refused, whoever sends it', () => {
    const manager = staff(['config:read', 'config:manage']);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(codeOf(() => shift({ method, principal: manager }))).toBe('400 CLOCK_READ_ONLY');
    }
    const unmatched = { method: 'POST', route: undefined, principal: manager };
    expect(codeOf(() => shift(unmatched))).toBe('400 CLOCK_READ_ONLY');
    // A preview stores nothing, so it may run at a moved time.
    for (const route of MOVABLE_PREVIEWS) {
      expect(shift({ method: 'POST', route })?.offsetMs).toBeGreaterThan(0);
      expect(codeOf(() => shift({ method: 'PUT', route }))).toBe('400 CLOCK_READ_ONLY');
    }
  });

  it('takes one ISO instant within two years', () => {
    expect(codeOf(() => shift({ header: 'next month' }))).toBe('400 CLOCK_INVALID');
    expect(codeOf(() => shift({ header: ['2026-12-01T00:00:00Z', 'x'] }))).toBe(
      '400 CLOCK_INVALID',
    );
    const far = new Date(NOW.getTime() + MAX_CLOCK_SHIFT_MS + 1).toISOString();
    expect(codeOf(() => shift({ header: far }))).toBe('400 CLOCK_INVALID');
    const past = new Date(NOW.getTime() - 86_400_000).toISOString();
    expect(shift({ header: past })?.offsetMs).toBe(-86_400_000);
  });

  it('moves only inside a request that asks', async () => {
    const staging = createStagingClock(fixedClock(NOW));
    expect(staging.clock.now()).toEqual(NOW);
    expect(staging.offset()).toBeUndefined();
    const inside = await staging.run(3_600_000, async () => {
      await Promise.resolve();
      return {
        now: staging.clock.now(),
        base: staging.base.now(),
        offset: staging.offset(),
        // What the audit log and the outbox date their rows at.
        wall: wallTime(staging.clock),
      };
    });
    expect(inside).toEqual({
      now: new Date(NOW.getTime() + 3_600_000),
      base: NOW,
      offset: 3_600_000,
      wall: NOW,
    });
    expect(staging.clock.now()).toEqual(NOW);
  });

  it('is refused by config outside staging', () => {
    const env = {
      DATABASE_URL: 'postgres://core_api_rw:pw@localhost:5432/app',
      IDENTITY_URL: 'http://identity.internal',
      CORE_API_CLIENT_ID: 'svc_01M4T0000000000000000000CA',
      CORE_API_CLIENT_SECRET: 'x'.repeat(43),
      MEDIA_BUCKET: 'brand-media',
      MEDIA_PUBLIC_BASE_URL: 'http://localhost:4566/brand-media',
      CORE_API_DATA_KEY: Buffer.alloc(32, 1).toString('base64'),
      CORE_API_HMAC_KEY: Buffer.alloc(32, 2).toString('base64'),
      STAGING_CLOCK_HOOK: 'true',
    };
    expect(() => loadConfig({ ...env, NODE_ENV: 'production', APP_ENV: 'production' })).toThrow(
      /STAGING_CLOCK_HOOK/,
    );
    expect(() => loadConfig(env)).toThrow(/STAGING_CLOCK_HOOK/);
    const staging = loadConfig({
      ...env,
      NODE_ENV: 'production',
      APP_ENV: 'staging',
      VERIFICATION_PROVIDER: 'mock',
    });
    expect(staging.STAGING_CLOCK_HOOK).toBe(true);
    expect(loadConfig({ ...env, STAGING_CLOCK_HOOK: undefined }).STAGING_CLOCK_HOOK).toBe(false);
  });
});

describe('the demo seed (§10.4)', () => {
  it("seeds each product's data only where the edition has it (editions.md §2.2)", () => {
    expect(demoSeedParts('combined')).toEqual({
      shop: true,
      services: true,
      stageTemplates: true,
    });
    expect(demoSeedParts('materials')).toEqual({
      shop: true,
      services: false,
      stageTemplates: false,
    });
    expect(demoSeedParts('projects')).toEqual({
      shop: false,
      services: true,
      stageTemplates: true,
    });
  });

  it('runs on staging and developers’ stacks only', () => {
    expect(demoSeedRefusal({ APP_ENV: 'staging', NODE_ENV: 'production' })).toBeNull();
    expect(demoSeedRefusal({ APP_ENV: 'development', NODE_ENV: 'development' })).toBeNull();
    expect(demoSeedRefusal({})).toBeNull();
    expect(demoSeedRefusal({ APP_ENV: 'production', NODE_ENV: 'production' })).toMatch(
      /APP_ENV=production/,
    );
    // A production task without APP_ENV is production.
    expect(demoSeedRefusal({ NODE_ENV: 'production' })).toMatch(/NODE_ENV=production/);
    expect(demoSeedRefusal({ APP_ENV: 'anything' })).not.toBeNull();
  });

  it('makes the same synthetic leads from the same seed', () => {
    const first = demoLeads({ seed: 7, count: 25, phoneBlock: '+919999900' });
    expect(demoLeads({ seed: 7, count: 25, phoneBlock: '+919999900' })).toEqual(first);
    expect(demoLeads({ seed: 8, count: 25, phoneBlock: '+919999900' })).not.toEqual(first);
    expect(new Set(first.map((l) => l.ref)).size).toBe(25);
    const a = generator(1);
    const b = generator(1);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('holds no real contact: reserved emails, the owner’s phone block, demo text', () => {
    const leads = demoLeads({ seed: 3, count: MAX_DEMO_LEADS, phoneBlock: '+919999900' });
    for (const lead of leads) {
      expect(lead.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`)).toBe(true);
      expect(lead.phone).toMatch(/^\+919999900\d{3}$/);
      expect(lead.pincode).toMatch(/^[1-9]\d{5}$/);
      expect(lead.message).toMatch(/\(demo data\)$/);
    }
    expect(new Set(leads.map((l) => l.phone)).size).toBe(MAX_DEMO_LEADS);
    expect(() => demoLeads({ seed: 3, count: 1, phoneBlock: '+9198' })).toThrow(/DEMO_PHONE/);
    expect(() =>
      demoLeads({ seed: 3, count: MAX_DEMO_LEADS + 1, phoneBlock: '+919999900' }),
    ).toThrow(/at most/);
  });
});

describe('who made an item (§10.4)', () => {
  it('is an import, a seed or a person here', () => {
    expect(provenanceOf({ createdBy: 'usr_1', packageId: 'cpi_1' })).toEqual({
      origin: 'import',
      importId: 'cpi_1',
      createdBy: 'usr_1',
    });
    expect(provenanceOf({ createdBy: 'system', packageId: null }).origin).toBe('seed');
    const hand = provenanceOf({ createdBy: 'usr_2', packageId: null });
    expect(hand.origin).toBe('person');
    expect(madeByHand({ revision: 1, checksum: 'x', provenance: hand })).toBe(true);
    expect(madeByHand(null)).toBe(false);
  });
});

// ---- pnpm config:* ---------------------------------------------------------------------------

const manifest = (environment: string, packageId: string): PackageFile['manifest'] => ({
  packageId,
  packageVersion: 3,
  producedAt: '2026-10-27T06:00:00.000Z',
  release: 'r1',
  environment,
  kinds: ['stage_template', 'custom_field'],
});
const STAGING: PackageFile = {
  format: 'brand:config-package/1',
  manifest: manifest('staging', 'cpk_a'),
  items: [
    {
      kind: 'stage_template',
      key: 'default:project',
      revision: 2,
      body: { stages: [{ key: 'new', label: 'Request received' }], path: 'project' },
      checksum: 'a',
    },
    {
      kind: 'custom_field',
      key: 'projects.site_floor',
      revision: 1,
      body: { a: 1 },
      checksum: 'b',
    },
    { kind: 'custom_field', key: 'leads.budget', revision: 1, body: { b: [1, 2] }, checksum: 'c' },
  ],
};
const PRODUCTION: PackageFile = {
  format: 'brand:config-package/1',
  manifest: manifest('production', 'cpk_b'),
  items: [
    {
      kind: 'stage_template',
      key: 'default:project',
      revision: 5,
      body: { path: 'project', stages: [{ label: 'New request', key: 'new' }] },
      checksum: 'd',
    },
    { kind: 'custom_field', key: 'leads.budget', revision: 4, body: { b: [1, 2] }, checksum: 'c' },
    { kind: 'custom_field', key: 'leads.source', revision: 1, body: {}, checksum: 'e' },
  ],
};

/** A fake core-api: answers by method and path, records every call. */
function fakeIo(
  routes: Record<string, (body: unknown) => { status: number; body: unknown }>,
  env: Record<string, string> = {},
  files: Record<string, string> = {},
) {
  const calls: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    async fetch(request) {
      const url = new URL(request.url);
      const name = `${request.method} ${url.host}${url.pathname}`;
      calls.push(name);
      const route = routes[name];
      const text = await request.text();
      const answer = route
        ? route(text ? JSON.parse(text) : undefined)
        : { status: 404, body: { error: { code: 'NOT_FOUND', message: name } } };
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    },
    readFile: (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`no file ${path}`);
      return content;
    },
    env: { CONFIG_SOURCE_TOKEN: 'source', CONFIG_TARGET_TOKEN: 'target', ...env },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { io, calls, out, err };
}

const drift = (environment: string) => ({
  package: { ...STAGING.manifest, includesEnvironment: false },
  here: { version: 'r1', environment },
  entries: [
    {
      kind: 'stage_template',
      key: 'default:project',
      change: 'conflict',
      reason: 'what is in force here was changed here',
      here: {
        revision: 5,
        checksum: 'd',
        provenance: { origin: 'person', importId: null, createdBy: 'usr_ops' },
      },
      diff: {
        changes: [{ path: 'stages[0].label', before: 'New request', after: 'Request received' }],
        truncated: false,
      },
    },
    {
      kind: 'custom_field',
      key: 'projects.site_floor',
      change: 'new',
      reason: null,
      here: null,
      diff: { changes: [{ path: '', after: { a: 1 } }], truncated: false },
    },
  ],
  onlyHere: [],
  byHand: 1,
});
const importView = (status = 'open') => ({
  id: 'cpi_1',
  status,
  entries: [
    {
      id: '1',
      kind: 'stage_template',
      key: 'default:project',
      change: 'conflict',
      reason: 'what is in force here was changed here',
      problems: [],
      environmentSpecific: false,
      decision: null,
      draft: null,
    },
    {
      id: '2',
      kind: 'custom_field',
      key: 'projects.site_floor',
      change: 'new',
      reason: null,
      problems: [],
      environmentSpecific: false,
      decision: 'accepted',
      draft: { id: 'cfi_2', status: 'draft' },
    },
  ],
});
const exported = {
  fileName: 'config-staging.json',
  sha256: 'f'.repeat(64),
  content: '{}',
  left: [],
};
const S = 'staging.test';
const P = 'production.test';
/** A preview the target keeps of the accepted drafts: its effects' counts reach the output. */
const previewView = {
  id: 'cpv_1',
  drafts: [{ type: 'item', id: 'cfi_2', kind: 'custom_field', key: 'projects.site_floor' }],
  effects: [
    {
      effect: 'stage_work',
      draft: 'item:cfi_2',
      label: 'Projects in flight',
      placed: true,
      counts: { inFlight: 3, wouldStop: 1 },
      samples: [{ id: 'prj_1', city: 'Bengaluru' }],
      truncated: false,
      notes: [],
      failed: null,
    },
  ],
};
const transferRoutes = (environment: string, extra: Record<string, () => unknown> = {}) => ({
  [`GET ${S}/admin/customise/packages/export`]: () => ({ status: 200, body: exported }),
  [`POST ${P}/admin/customise/packages/compare`]: () => ({ status: 200, body: drift(environment) }),
  [`POST ${P}/admin/customise/packages`]: () => ({ status: 201, body: importView() }),
  [`POST ${P}/admin/customise/packages/cpi_1/entries/2/accept`]: () => ({
    status: 200,
    body: importView(),
  }),
  // The accepted drafts' preview (adaptability.md §10.2, R3-37).
  [`POST ${P}/admin/customise/previews`]: () => ({ status: 201, body: previewView }),
  ...Object.fromEntries(
    Object.entries(extra).map(([k, f]) => [k, () => ({ status: 200, body: f() })]),
  ),
});
const ARGS = ['--source', `http://${S}`, '--target', `http://${P}`, '--kinds', 'stage_template'];

describe('pnpm config:* arguments', () => {
  it('reads each command’s form and refuses the rest', () => {
    expect(parseCli(['diff', 'a.json', 'b.json']).files).toEqual(['a.json', 'b.json']);
    const live = parseCli(['diff', '--target', 'https://api.example', '--file', 'a.json']);
    expect(live).toMatchObject({ target: 'https://api.example', file: 'a.json' });
    expect(parseCli(['promote', ...ARGS, '--keys', 'a, b'])).toMatchObject({
      kinds: ['stage_template'],
      keys: ['a', 'b'],
      activate: false,
    });
    const usage = (argv: string[]) => {
      try {
        parseCli(argv);
      } catch (error) {
        return (error as { exitCode: number }).exitCode;
      }
      return 0;
    };
    expect(usage(['activate'])).toBe(EXIT.usage);
    expect(usage(['diff', 'a.json'])).toBe(EXIT.usage);
    expect(usage(['diff', '--target', 'https://x.example'])).toBe(EXIT.usage);
    expect(usage(['diff', '--target', 'ftp://x', '--file', 'a.json'])).toBe(EXIT.usage);
    expect(usage(['diff', '--target', 'https://x.example', '--source', 'https://y.example'])).toBe(
      EXIT.usage,
    );
    expect(usage(['promote', '--source', `http://${S}`, '--kinds', 'x'])).toBe(EXIT.usage);
    expect(usage(['promote', '--source', `http://${S}`, '--target', `http://${P}`])).toBe(
      EXIT.usage,
    );
    expect(usage(['promote', ...ARGS, '--activate'])).toBe(EXIT.usage);
    expect(usage(['refresh', ...ARGS, '--token', 'x'])).toBe(EXIT.usage);
  });

  it('sends a session over https, or plain http to this machine or a test host only', () => {
    expect(addressProblem('https://api.example')).toBeNull();
    expect(addressProblem('http://localhost:4002')).toBeNull();
    expect(addressProblem('http://127.0.0.1:4002')).toBeNull();
    expect(addressProblem('http://[::1]:4002')).toBeNull();
    expect(addressProblem(`http://${S}`)).toBeNull();
    expect(addressProblem('http://api.staging.example')).toMatch(/must be https/);
    expect(addressProblem('http://localhost.example')).toMatch(/must be https/);
    expect(addressProblem('https://ops:secret@api.example')).toMatch(/user or password/);
    expect(addressProblem('ftp://api.example')).toMatch(/must be https/);
    expect(addressProblem('api.example')).toMatch(/address/);
  });
});

describe('pnpm config:diff offline', () => {
  it('lists what each has alone and every field that differs', () => {
    const diff = diffPackages(STAGING, PRODUCTION);
    expect(diff.changed).toEqual([
      {
        kind: 'stage_template',
        key: 'default:project',
        changes: [{ path: 'stages[0].label', before: 'Request received', after: 'New request' }],
      },
    ]);
    expect(diff.onlyInA).toEqual([{ kind: 'custom_field', key: 'projects.site_floor' }]);
    expect(diff.onlyInB).toEqual([{ kind: 'custom_field', key: 'leads.source' }]);
    expect(diff.unchanged).toBe(1);
    expect(fieldChanges({ a: 1, b: [1] }, { b: [1, 2], c: 3 })).toEqual([
      { path: 'a', before: 1 },
      { path: 'b[1]', after: 2 },
      { path: 'c', after: 3 },
    ]);
    expect(canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
  });

  it('exits 1 on drift and 0 without, reading only the files', async () => {
    const files = {
      'a.json': JSON.stringify(STAGING),
      'b.json': JSON.stringify(PRODUCTION),
      'not.json': '{',
    };
    const { io, calls, out } = fakeIo({}, {}, files);
    expect(await runCli(['diff', 'a.json', 'b.json'], io)).toBe(EXIT.drift);
    expect(calls).toEqual([]);
    expect(out).toContain('  changed    stage_template "default:project"');
    expect(out).toContain('      stages[0].label: "Request received" → "New request"');
    expect(out).toContain('  only in b  custom_field "leads.source"');
    expect(out.at(-1)).toBe('3 difference(s), 1 unchanged.');
    expect(await runCli(['diff', 'a.json', 'a.json'], io)).toBe(EXIT.ok);
    const bad = fakeIo({}, {}, files);
    expect(await runCli(['diff', 'a.json', 'not.json'], bad.io)).toBe(EXIT.usage);
    expect(bad.err).toEqual(['not.json is not JSON']);
    expect(() => readPackage('{"format":"x"}', 'x.json')).toThrow(/brand:config-package\/1/);
  });
});

describe('pnpm config:promote', () => {
  it('drafts what differs with its diff, leaves a conflict and never activates', async () => {
    const { io, calls, out } = fakeIo(transferRoutes('production'));
    expect(await runCli(['promote', ...ARGS], io)).toBe(EXIT.ok);
    expect(calls).toEqual([
      `GET ${S}/admin/customise/packages/export`,
      `POST ${P}/admin/customise/packages/compare`,
      `POST ${P}/admin/customise/packages`,
      `POST ${P}/admin/customise/packages/cpi_1/entries/2/accept`,
      `POST ${P}/admin/customise/previews`,
    ]);
    expect(calls.some((c) => c.endsWith('/activate'))).toBe(false);
    // The drafts' preview, kept on the target: its counts in the output, never its samples.
    expect(out).toContain('  preview    cpv_1');
    expect(out).toContain('    Projects in flight: inFlight 3, wouldStop 1');
    expect(out.join('\n')).not.toContain('prj_1');
    expect(out).toContain('      stages[0].label: "New request" → "Request received"');
    expect(out.some((l) => l.includes('[here: by hand (usr_ops), revision 5]'))).toBe(true);
    expect(out).toContain('import cpi_1: 1 item(s) drafted');
    expect(out.some((l) => l.startsWith('  skipped    stage_template "default:project"'))).toBe(
      true,
    );
    expect(out.at(-1)).toMatch(/^Drafts only/);
  });

  it('needs the tokens from the environment', async () => {
    const { io, calls, err } = fakeIo(transferRoutes('production'));
    const without = { ...io, env: {} };
    expect(await runCli(['promote', ...ARGS], without)).toBe(EXIT.usage);
    expect(err[0]).toMatch(/CONFIG_SOURCE_TOKEN/);
    expect(calls).toEqual([]);
  });
});

describe('pnpm config:refresh', () => {
  it('refuses to activate in production before importing anything', async () => {
    const { io, calls, err } = fakeIo(transferRoutes('production'));
    expect(await runCli(['refresh', ...ARGS, '--activate'], io)).toBe(EXIT.usage);
    expect(err[0]).toMatch(/refusing to activate on production/);
    expect(calls).not.toContain(`POST ${P}/admin/customise/packages`);
  });

  it('refuses to activate where the target does not say it is staging', async () => {
    // `unknown`: a production build without APP_ENV says so (server.ts).
    for (const environment of ['unknown', 'Staging', '']) {
      const { io, calls } = fakeIo(transferRoutes(environment));
      expect(await runCli(['refresh', ...ARGS, '--activate'], io)).toBe(EXIT.usage);
      expect(calls).not.toContain(`POST ${P}/admin/customise/packages`);
    }
    const compare = `POST ${P}/admin/customise/packages/compare`;
    const silent = transferRoutes('staging', {
      [compare]: () => ({ ...drift('staging'), here: undefined }),
    });
    const { io, calls, err } = fakeIo(silent);
    expect(await runCli(['refresh', ...ARGS, '--activate'], io)).toBe(EXIT.usage);
    expect(err[0]).toMatch(/refusing to activate on unknown/);
    expect(calls).not.toContain(`POST ${P}/admin/customise/packages`);
  });

  it('activates on staging, by the second person when one is set', async () => {
    const activate = `POST ${P}/admin/customise/packages/cpi_1/activate`;
    const routes = transferRoutes('staging', { [activate]: () => importView('activated') });
    const { io, calls, out } = fakeIo(routes, { CONFIG_ACTIVATOR_TOKEN: 'second' });
    expect(await runCli(['refresh', ...ARGS, '--activate', '--json'], io)).toBe(EXIT.ok);
    expect(calls.at(-1)).toBe(activate);
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      importId: 'cpi_1',
      activation: 'activated',
    });
  });

  it('leaves the import open when a second person is needed', async () => {
    const routes = {
      ...transferRoutes('staging'),
      [`POST ${P}/admin/customise/packages/cpi_1/activate`]: () => ({
        status: 403,
        body: { error: { code: 'SECOND_PERSON_REQUIRED', message: 'Another person.' } },
      }),
    };
    const { io, out } = fakeIo(routes);
    expect(await runCli(['refresh', ...ARGS, '--activate'], io)).toBe(EXIT.ok);
    expect(out.at(-1)).toMatch(/^Not activated: an item needs a second person/);
  });

  it('discards an import with nothing accepted', async () => {
    const discard = `POST ${P}/admin/customise/packages/cpi_1/discard`;
    const routes = {
      ...transferRoutes('staging'),
      [`POST ${P}/admin/customise/packages/cpi_1/entries/2/accept`]: () => ({
        status: 403,
        body: { error: { code: 'FORBIDDEN', message: 'Needs customise:manage.' } },
      }),
      [discard]: () => ({ status: 200, body: importView('discarded') }),
    };
    const { io, calls, out } = fakeIo(routes);
    expect(await runCli(['refresh', ...ARGS], io)).toBe(EXIT.ok);
    expect(calls.at(-1)).toBe(discard);
    expect(out).toContain('Nothing accepted; the import was discarded.');
  });
});

describe('the demo seed’s default commission', () => {
  it('adds a default once, and leaves one that is there at any rate', async () => {
    const { seedDefaultCommission } = await import('../src/modules/pricing');
    const rules: { kind: string; scope: string; rateBps?: number }[] = [];
    const pricing = {
      listRules: async (filter: { kind?: string; scope?: string }) =>
        rules.filter((r) => r.kind === filter.kind && r.scope === filter.scope),
      addRule: async (rule: { kind: string; scope: string; rateBps?: number }) => {
        rules.push(rule);
        return rule;
      },
    } as unknown as Parameters<typeof seedDefaultCommission>[0];
    expect(await seedDefaultCommission(pricing, 1000, { userId: 'system' })).toBe(1);
    expect(rules).toEqual([{ kind: 'commission', scope: 'default', rateBps: 1000 }]);
    // A rerun, or an operator's own default, changes nothing.
    expect(await seedDefaultCommission(pricing, 1500, { userId: 'system' })).toBe(0);
    expect(rules).toHaveLength(1);
  });
});

describe('the demo seed’s starter services', () => {
  it('lists services the catalogue would accept, under trades the migration seeds', async () => {
    const { DEMO_SERVICES, demoServiceTaxRates } = await import('../src/seed-demo-data');
    const { SAC, SERVICE_CODE, WORK_UNITS } = await import('../src/modules/catalogue');
    // The trades of migration 0067 the demo uses.
    const seededTrades = ['plumbing', 'painting', 'tiling'];
    expect(DEMO_SERVICES.length).toBeGreaterThanOrEqual(2);
    expect(new Set(DEMO_SERVICES.map((s) => s.code)).size).toBe(DEMO_SERVICES.length);
    for (const service of DEMO_SERVICES) {
      expect(service.code).toMatch(SERVICE_CODE);
      expect(service.sacCode).toMatch(SAC);
      expect(seededTrades).toContain(service.trade);
      expect(service.workItems.length).toBeGreaterThan(0);
      // A service's work items are unique by name.
      expect(new Set(service.workItems.map((w) => w.name)).size).toBe(service.workItems.length);
      for (const item of service.workItems) expect(WORK_UNITS).toContain(item.unit);
    }
    // One rate per SAC code, each service's among them.
    const rates = demoServiceTaxRates();
    expect(new Set(rates.map((r) => r.code)).size).toBe(rates.length);
    expect(rates.map((r) => r.code).sort()).toEqual(
      [...new Set(DEMO_SERVICES.map((s) => s.sacCode))].sort(),
    );
    expect(rates.every((r) => r.rateBps === 1800)).toBe(true);
    expect(demoServiceTaxRates([{ sacCode: '995474' }, { sacCode: '995474' }])).toEqual([
      { code: '995474', rateBps: 1800 },
    ]);
  });

  it('makes a missing service with its work items, and leaves one that exists alone', async () => {
    const { seedServices } = await import('../src/modules/catalogue');
    const made = new Map<
      string,
      { position: number; items: { name: string; position: number }[] }
    >();
    // Ops' own tiling, with no work items: the seed must not add to it.
    made.set('tiling', { position: 5, items: [] });
    const services = {
      service: async (code: string) => (made.has(code) ? { code } : undefined),
      createService: async (code: string, input: { position: number }) => {
        made.set(code, { position: input.position, items: [] });
        return { code };
      },
      createWorkItem: async (code: string, input: { name: string; position: number }) => {
        made.get(code)?.items.push({ name: input.name, position: input.position });
        return input;
      },
    } as unknown as Parameters<typeof seedServices>[0];
    const list = [
      {
        code: 'tiling',
        name: 'Tiling',
        trade: 'tiling',
        sacCode: '995474',
        description: '',
        workItems: [{ name: 'Floor tiling', unit: 'sqft' as const, includesMaterials: false }],
      },
      {
        code: 'painting',
        name: 'Painting',
        trade: 'painting',
        sacCode: '995473',
        description: '',
        workItems: [
          { name: 'Walls', unit: 'sqft' as const, includesMaterials: true },
          { name: 'Ceilings', unit: 'sqft' as const, includesMaterials: true },
        ],
      },
    ];
    expect(await seedServices(services, list, { userId: 'system' })).toBe(1);
    expect(made.get('tiling')).toEqual({ position: 5, items: [] });
    expect(made.get('painting')).toEqual({
      position: 20,
      items: [
        { name: 'Walls', position: 10 },
        { name: 'Ceilings', position: 20 },
      ],
    });
    // A rerun changes nothing.
    expect(await seedServices(services, list, { userId: 'system' })).toBe(0);
    expect(made.get('painting')?.items).toHaveLength(2);
  });

  it('makes a consultation calendar for the named staff member once (FI-18)', async () => {
    const calls: string[] = [];
    let existing: { id: string } | undefined;
    const calendars = {
      byRef: async () => existing,
      create: async (_kind: string, ref: string, input: { skills: string[] }) => {
        calls.push(`create ${ref} ${input.skills.join()}`);
        existing = { id: 'rsc_1' };
        return existing;
      },
      setHours: async (id: string, hours: unknown[]) => {
        calls.push(`hours ${id} ${hours.length}`);
      },
    } as unknown as Parameters<typeof seedConsultCalendar>[0];
    const staff = 'usr_01HZZZZZZZZZZZZZZZZZZZZZZZ';
    expect(await seedConsultCalendar(calendars, staff, { type: 'system' })).toBe(true);
    expect(calls).toEqual([`create ${staff} consult`, 'hours rsc_1 6']);
    expect(hoursProblems([...DEMO_CONSULT_HOURS])).toEqual([]);
    // A rerun leaves the calendar, and whatever hours Ops has since set, alone.
    expect(await seedConsultCalendar(calendars, staff, { type: 'system' })).toBe(false);
    expect(calls).toHaveLength(2);
    await expect(seedConsultCalendar(calendars, 'someone', { type: 'system' })).rejects.toThrow();
  });
});
