import { describe, expect, it, vi } from 'vitest';
import {
  BRAND_SOURCE_PATH,
  brandConfigSource,
  EXIT,
  parseKitArgs,
  runKitCli,
  type CompanySetup,
  type KitIo,
} from '../src/index';
import { fullLogos, templateFiles, templateJson } from './fixtures';

/** The repository in memory: the template under company-kit/, and the folders a tree has. */
function memoryIo(
  options: {
    files?: Record<string, string | null>;
    bytes?: Record<string, Uint8Array>;
    folders?: string[];
    runCodes?: number[];
    env?: Record<string, string>;
    applyOnline?: KitIo['applyOnline'] | null;
  } = {},
) {
  const text: Record<string, string | null> = {
    ...Object.fromEntries(Object.entries(templateFiles()).map(([n, t]) => [`company-kit/${n}`, t])),
    ...options.files,
  };
  const bytes: Record<string, Uint8Array> = { ...options.bytes };
  const folders = new Set(
    options.folders ?? [
      'packages/brand-config/assets',
      'apps/web/public',
      'apps/pro/public',
      'apps/seller/public',
      'apps/ops/public',
    ],
  );
  const written: Record<string, string | Uint8Array> = {};
  const runs: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const codes = [...(options.runCodes ?? [])];
  const sent: { setup: CompanySetup; api: string; token: string }[] = [];
  const io: KitIo = {
    readText: (path) => text[path] ?? null,
    readBytes: (path) => bytes[path] ?? null,
    folderExists: (path) => folders.has(path),
    writeText: (path, t) => {
      written[path] = t;
    },
    writeBytes: (path, b) => {
      written[path] = b;
    },
    run: async (command, args) => {
      runs.push([command, ...args].join(' '));
      return codes.shift() ?? 0;
    },
    applyOnline:
      options.applyOnline === null
        ? undefined
        : (options.applyOnline ??
          (async (setup, api, token) => {
            sent.push({ setup, api, token });
            return ['sent'];
          })),
    env: options.env ?? {},
    now: () => new Date('2026-12-02T08:00:00Z'),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { io, written, runs, out, err, sent };
}

const kitBytes = () =>
  Object.fromEntries(Object.entries(fullLogos()).map(([p, b]) => [`company-kit/${p}`, b]));

describe('parseKitArgs', () => {
  it('reads the command, the kit folder and the flags', () => {
    expect(parseKitArgs(['check'])).toEqual({
      command: 'check',
      kit: 'company-kit',
      production: false,
      dryRun: false,
      api: null,
    });
    expect(
      parseKitArgs([
        'apply',
        '--kit',
        'kits/acme/',
        '--production',
        '--dry-run',
        '--api',
        'https://api.x.in/',
      ]),
    ).toEqual({
      command: 'apply',
      kit: 'kits/acme',
      production: true,
      dryRun: true,
      api: 'https://api.x.in',
    });
  });

  it('refuses an unknown command or option, a flag without its value and a bad address', () => {
    for (const argv of [
      [],
      ['build'],
      ['check', '--api', 'https://x'],
      ['check', '--dry-run'],
      ['apply', '--kit'],
      ['apply', '--kit', '--production'],
      ['apply', '--api', 'ftp://x'],
      ['apply', '--force'],
    ]) {
      expect(() => parseKitArgs(argv), argv.join(' ')).toThrow();
    }
  });
});

describe('kit:check', () => {
  it('passes the template with its warnings, and says how many', async () => {
    const { io, out } = memoryIo();
    expect(await runKitCli(['check'], io)).toBe(EXIT.ok);
    expect(out.at(-1)).toMatch(/^company-kit: no errors, \d+ warnings$/);
    expect(out.every((line) => !line.startsWith('ERROR'))).toBe(true);
  });

  it('fails with the errors listed first, for production', async () => {
    const { io, out, err } = memoryIo();
    expect(await runKitCli(['check', '--production'], io)).toBe(EXIT.findings);
    expect(out[0]).toMatch(/^ERROR {3}brand\.json: still the placeholder's/);
    expect(err).toEqual(['company-kit: fix the errors above']);
  });

  it('answers usage for a bad command line', async () => {
    const { io, err } = memoryIo();
    expect(await runKitCli(['nope'], io)).toBe(EXIT.usage);
    expect(err[0]).toMatch(/^usage: /);
  });
});

describe('kit:apply', () => {
  it('writes the brand file and every logo, skips apps the tree lacks, then formats and rebuilds', async () => {
    const { io, written, runs, out } = memoryIo({
      bytes: kitBytes(),
      folders: ['packages/brand-config/assets', 'apps/web/public', 'apps/ops/public'],
    });
    expect(await runKitCli(['apply'], io)).toBe(EXIT.ok);
    expect(written[BRAND_SOURCE_PATH]).toBe(brandConfigSource(templateJson('brand.json') as never));
    expect(Object.keys(written)).toContain('apps/web/public/apple-touch-icon.png');
    expect(Object.keys(written)).toContain('apps/ops/public/favicon.ico');
    expect(Object.keys(written)).not.toContain('apps/pro/public/favicon.ico');
    expect(out).toContain('skips apps/seller/public/icon-192.png: this product has no such app');
    expect(runs).toEqual([`pnpm exec prettier --write ${BRAND_SOURCE_PATH}`, 'pnpm tokens:build']);
    expect(out.at(-1)).toMatch(/apply again with --api/);
  });

  it('writes nothing and runs nothing on a dry run, and says what it would send', async () => {
    const { io, written, runs, out, sent } = memoryIo({ env: { KIT_TOKEN: 't' } });
    expect(await runKitCli(['apply', '--dry-run', '--api', 'https://api.x.in'], io)).toBe(EXIT.ok);
    expect(written).toEqual({});
    expect(runs).toEqual([]);
    expect(sent).toEqual([]);
    expect(out).toContain(`would write ${BRAND_SOURCE_PATH}`);
    expect(out.at(-2)).toBe('would send 3 settings, 1 cities');
  });

  it('refuses to apply a kit with errors, and stops when a build step fails', async () => {
    const bad = memoryIo({ files: { 'company-kit/brand.json': '{}' } });
    expect(await runKitCli(['apply'], bad.io)).toBe(EXIT.findings);
    expect(bad.err).toEqual(['company-kit: fix the errors above before applying']);
    expect(bad.written).toEqual({});

    const failing = memoryIo({ runCodes: [0, 2] });
    expect(await runKitCli(['apply'], failing.io)).toBe(EXIT.failed);
    expect(failing.err).toEqual(['pnpm tokens:build failed (2)']);
  });

  it('sends the setup with the token from KIT_TOKEN', async () => {
    const { io, sent, out } = memoryIo({ env: { KIT_TOKEN: 'staff-token' } });
    expect(await runKitCli(['apply', '--api', 'https://api.x.in'], io)).toBe(EXIT.ok);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.api).toBe('https://api.x.in');
    expect(sent[0]?.token).toBe('staff-token');
    expect(sent[0]?.setup.package?.items.map((i) => i.key)).toEqual([
      'comms.inbox.shown_days@default',
      'network.disclosure.require_care_contact@default',
      'reviews.replies.enabled@default',
    ]);
    expect(sent[0]?.setup.cities.map((c) => c.slug)).toEqual(['bengaluru']);
    expect(out.at(-1)).toBe('sent');
  });

  it('sends no package when the configuration sets nothing', async () => {
    const { io, sent } = memoryIo({
      env: { KIT_TOKEN: 't' },
      files: { 'company-kit/configuration.json': '{"settings":{}}' },
    });
    expect(await runKitCli(['apply', '--api', 'https://api.x.in'], io)).toBe(EXIT.ok);
    expect(sent[0]?.setup.package).toBeNull();
  });

  it('needs KIT_TOKEN and a way to reach the deployment, and reports a refusal', async () => {
    const noToken = memoryIo();
    expect(await runKitCli(['apply', '--api', 'https://api.x.in'], noToken.io)).toBe(EXIT.usage);
    expect(noToken.err[0]).toMatch(/^KIT_TOKEN is not set/);

    const unwired = memoryIo({ env: { KIT_TOKEN: 't' }, applyOnline: null });
    expect(await runKitCli(['apply', '--api', 'https://api.x.in'], unwired.io)).toBe(EXIT.failed);

    const refused = memoryIo({
      env: { KIT_TOKEN: 't' },
      applyOnline: vi.fn().mockRejectedValue(new Error('POST /admin/cities answered 403')),
    });
    expect(await runKitCli(['apply', '--api', 'https://api.x.in'], refused.io)).toBe(EXIT.failed);
    expect(refused.err).toEqual(['the deployment refused: POST /admin/cities answered 403']);

    const thrown = memoryIo({
      env: { KIT_TOKEN: 't' },
      applyOnline: vi.fn().mockRejectedValue('down'),
    });
    expect(await runKitCli(['apply', '--api', 'https://api.x.in'], thrown.io)).toBe(EXIT.failed);
    expect(thrown.err).toEqual(['the deployment refused: down']);
  });
});
