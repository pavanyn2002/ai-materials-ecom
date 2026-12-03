import { brandConfig } from '../../brand-config/src/brand.config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkKit,
  checksumOf,
  findingLines,
  gstinCheckCharacter,
  hasErrors,
  kitPackage,
  type Finding,
} from '../src/index';
import {
  brandWith,
  fullLogos,
  ico,
  memoryKit,
  png,
  ROOT,
  templateFiles,
  templateJson,
  templateWith,
} from './fixtures';

const DEV = { production: false };
const PROD = { production: true };
const errorsOf = (findings: readonly Finding[]) =>
  findings.filter((f) => f.level === 'error').map((f) => `${f.file}: ${f.message}`);

/** A filled-in brand: a real-looking identity on non-reserved hosts (still fictional). */
const filledBrand = () =>
  brandWith((b) => {
    const first14 = '29AAGCB1234C1Z';
    b.legal = {
      entityName: 'Sample Builders Private Limited',
      gstin: `${first14}${gstinCheckCharacter(first14)}`,
      address: '12 Station Road, Bengaluru 560001',
      pan: 'AAGCB1234C',
      cin: 'U45200KA2020PTC123456',
    };
    b.email = {
      fromName: 'Sample Builders',
      fromAddress: 'noreply@samplebuilders.in',
      supportAddress: 'help@samplebuilders.in',
    };
    b.support.phone = '+918012345678';
    b.support.grievanceOfficer = {
      name: 'A. Officer',
      designation: 'Grievance Officer',
      email: 'grievance@samplebuilders.in',
      phone: '+918012345679',
    };
    for (const env of ['staging', 'production'] as const) {
      b.domains[env] = Object.fromEntries(
        Object.keys(b.domains[env]).map((app) => [app, `https://${app}.${env}.samplebuilders.in`]),
      ) as typeof b.domains.staging;
    }
  });

const realProviders = templateFiles()['providers.env']!.replace(
  /^(\w+_PROVIDER)=.*$/gm,
  (_line, key: string) =>
    `${key}=${
      {
        EMAIL_PROVIDER: 'ses',
        SMS_PROVIDER: '',
        WHATSAPP_PROVIDER: '',
        PUSH_PROVIDER: 'webpush',
        PAYMENTS_PROVIDER: 'razorpay',
        ESCROW_BANK_PROVIDER: 'none',
        WAGE_PAYOUT_PROVIDER: 'none',
        EINVOICE_PROVIDER: 'gsp',
        VERIFICATION_PROVIDER: '',
        GST_PROVIDER: '',
        VIDEO_PROVIDER: 'google',
        AI_PROVIDER: 'off',
        IMAGE_EMBEDDINGS_PROVIDER: 'off',
        SEGMENTATION_PROVIDER: 'off',
      }[key] ?? ''
    }`,
);

describe('the shipped template', () => {
  it('passes the check with warnings only, and is the shipped brand to the letter', () => {
    const { kit, findings } = checkKit(memoryKit(templateFiles()), DEV);
    expect(errorsOf(findings)).toEqual([]);
    expect(kit).not.toBeNull();
    expect(templateJson('brand.json')).toEqual(JSON.parse(JSON.stringify(brandConfig)));
  });

  it('fails for production while it holds the placeholder, empty logo slots and stand-ins', () => {
    const errors = errorsOf(checkKit(memoryKit(templateFiles()), PROD).findings);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^brand\.json: still the placeholder's: legal\.gstin, .*domains\.production\.\*/,
        ),
        expect.stringMatching(/^logos\/favicon\.ico: empty/),
        expect.stringMatching(
          /^providers\.env: PAYMENTS_PROVIDER: mock stands in .*choose razorpay/,
        ),
        expect.stringMatching(/^providers\.env: SMS_PROVIDER: log .*add an adapter/),
      ]),
    );
  });

  it('passes for production once filled in, but for the kinds this release has no real adapter for', () => {
    const files = templateWith(
      { 'brand.json': filledBrand(), 'providers.env': realProviders },
      fullLogos(),
    );
    expect(errorsOf(checkKit(files, PROD).findings)).toEqual([
      'providers.env: SMS_PROVIDER: (empty) is not one of log, mock',
      'providers.env: WHATSAPP_PROVIDER: (empty) is not one of log, mock',
      'providers.env: VERIFICATION_PROVIDER: (empty) is not one of mock',
      'providers.env: GST_PROVIDER: (empty) is not one of mock',
    ]);
    const standIns = realProviders.replace(
      /^(SMS|WHATSAPP|VERIFICATION|GST)_PROVIDER=$/gm,
      (line) => `${line}mock`,
    );
    const { kit, findings } = checkKit(
      templateWith({ 'brand.json': filledBrand(), 'providers.env': standIns }, fullLogos()),
      DEV,
    );
    expect(findings.map((f) => `${f.level} ${f.message.split(':')[0]}`)).toEqual([
      'warning SMS_PROVIDER',
      'warning WHATSAPP_PROVIDER',
      'warning VERIFICATION_PROVIDER',
      'warning GST_PROVIDER',
    ]);
    expect(kit?.brand.legal.pan).toBe('AAGCB1234C');
  });

  it('prints errors before warnings', () => {
    const lines = findingLines([
      { level: 'warning', file: 'a', message: 'later' },
      { level: 'error', file: 'b', message: 'first' },
    ]);
    expect(lines).toEqual(['ERROR   b: first', 'warning a: later']);
  });
});

describe('brand.json', () => {
  it('is refused when missing, not JSON, or out of its schema', () => {
    expect(errorsOf(checkKit(templateWith({ 'brand.json': null }), DEV).findings)).toContain(
      'brand.json: missing',
    );
    expect(errorsOf(checkKit(templateWith({ 'brand.json': '{' }), DEV).findings)).toContain(
      'brand.json: not valid JSON',
    );
    const bad = brandWith((b) => {
      b.legal.gstin = 'not a gstin';
    });
    expect(errorsOf(checkKit(templateWith({ 'brand.json': bad }), DEV).findings)).toEqual([
      expect.stringMatching(/^brand\.json: legal\.gstin: /),
    ]);
  });

  it('refuses a GSTIN with a wrong check character, an unknown state or another PAN', () => {
    const errors = errorsOf(
      checkKit(
        templateWith({
          'brand.json': brandWith((b) => {
            b.legal.gstin = '99AAACA0000A1ZA';
            b.legal.pan = 'AAACB0000A';
          }),
        }),
        DEV,
      ).findings,
    );
    expect(errors).toEqual([
      'brand.json: legal.gstin: 99 is not a GST state code in use',
      'brand.json: legal.gstin: the last character is not its check character; is it mistyped?',
      'brand.json: legal.pan: the GSTIN carries the PAN AAACA0000A, not AAACB0000A',
    ]);
  });

  it('refuses colours that leave text short of AA, on the site and in the console', () => {
    const errors = errorsOf(
      checkKit(
        templateWith({
          'brand.json': brandWith((b) => {
            b.theme.paper = '#333333';
            b.theme.console.surface = '#222222';
          }),
        }),
        DEV,
      ).findings,
    );
    expect(errors.some((e) => e.startsWith('brand.json: theme.paper: '))).toBe(true);
    expect(errors.some((e) => e.startsWith('brand.json: theme.console.surface: '))).toBe(true);
  });

  it('keeps the asset file names the kit writes, and https for staging and production', () => {
    const findings = checkKit(
      templateWith({
        'brand.json': brandWith((b) => {
          b.assets.favicon = 'other.ico';
          b.domains.production.web = 'http://www.samplebuilders.in';
        }),
      }),
      PROD,
    ).findings;
    expect(errorsOf(findings)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^brand\.json: assets: the kit names the files/),
        'brand.json: domains.production.web: not an https address',
      ]),
    );
  });
});

describe('logos', () => {
  it('refuses an image of the wrong kind or size, naming what the slot needs', () => {
    const errors = errorsOf(
      checkKit(
        templateWith(
          {},
          {
            'logos/logo.png': png(300, 300),
            'logos/logo-mark.png': png(512, 256),
            'logos/icon-512.png': ico(),
            'logos/icon-192.png': png(200, 200),
            'logos/apple-touch-icon.png': new Uint8Array([1, 2, 3]),
            'logos/favicon.ico': ico(0),
          },
        ),
        DEV,
      ).findings,
    );
    expect(errors).toEqual([
      'logos/logo.png: is 300 × 300 px; it must be the logo with the name, wider than tall, at least 480 px wide',
      'logos/logo-mark.png: is 512 × 256 px; it must be the mark alone, square, at least 512 px',
      'logos/icon-512.png: is not a PNG image; it must be the app icon, 512 × 512 px',
      'logos/icon-192.png: is 200 × 200 px; it must be the app icon, 192 × 192 px',
      'logos/apple-touch-icon.png: is not a PNG image; it must be the icon phones keep on the home screen, 180 × 180 px',
      'logos/favicon.ico: is not an .ico file; it must be the browser tab icon, an .ico file (16 and 32 px inside)',
    ]);
  });
});

describe('configuration.json', () => {
  const withSettings = (settings: unknown) =>
    templateWith({ 'configuration.json': JSON.stringify({ settings }) });

  it('refuses keys a package never carries, malformed keys and empty values', () => {
    const errors = errorsOf(
      checkKit(
        withSettings({
          'brand.names.product': 'X',
          'compliance.dark_patterns.certificates': [],
          'automations.webhooks.allowed_hosts': [],
          NotAKey: 1,
          'reviews.replies.enabled': null,
        }),
        DEV,
      ).findings,
    );
    expect(errors).toEqual([
      'configuration.json: settings.brand.names.product: not in a package: the brand is brand.json',
      'configuration.json: settings.compliance.dark_patterns.certificates: not in a package: a certificate names its signatory',
      'configuration.json: settings.automations.webhooks.allowed_hosts: not in a package: the hosts webhooks may call are each deployment’s own',
      'configuration.json: settings.NotAKey: not a setting key',
      'configuration.json: settings.reviews.replies.enabled: no value',
    ]);
  });

  it('refuses a file of another shape', () => {
    const errors = errorsOf(
      checkKit(templateWith({ 'configuration.json': '{"features": {}}' }), DEV).findings,
    );
    expect(errors[0]).toMatch(/^configuration\.json: /);
  });

  it('becomes a package whose checksums are the ones core-api computes', () => {
    const shipped = JSON.parse(
      readFileSync(resolve(ROOT, 'config-packages/default-choices.json'), 'utf8'),
    ) as { items: { key: string; body: { value: unknown }; checksum: string }[] };
    const settings = Object.fromEntries(shipped.items.map((i) => [i.key, i.body.value]));
    const pkg = kitPackage({ settings }, new Date('2026-12-02T00:00:00Z'));
    expect(pkg.format).toBe('brand:config-package/1');
    expect(pkg.manifest.producedAt).toBe('2026-12-02T00:00:00.000Z');
    for (const item of shipped.items) {
      expect(pkg.items.find((i) => i.key === item.key)?.checksum).toBe(item.checksum);
    }
    expect(kitPackage({ settings: { 'a.b': 1 } }, new Date()).items[0]?.key).toBe('a.b@default');
    expect(checksumOf({ b: 1, a: [undefined, { d: undefined, c: 2 }] })).toBe(
      checksumOf({ a: [null, { c: 2 }], b: 1 }),
    );
  });
});

describe('company.json', () => {
  const withCompany = (company: unknown, providers?: string) =>
    templateWith({
      'company.json': JSON.stringify(company),
      ...(providers ? { 'providers.env': providers } : {}),
    });
  const city = (slug: string, extra: Record<string, unknown> = {}) => ({
    slug,
    name: 'Pune',
    stateCode: '27',
    pincodePrefixes: ['411'],
    ...extra,
  });
  const line = (code: string) => ({
    code,
    name: 'Waterproofing',
    trade: 'waterproofing',
    sacCode: '995469',
  });

  it('warns that a city outside the GSTIN’s state needs its own registration to launch', () => {
    const { findings } = checkKit(withCompany({ cities: [city('pune')], serviceLines: [] }), DEV);
    expect(findings).toContainEqual({
      level: 'warning',
      file: 'company.json',
      message: "cities.pune: launching it needs a GSTIN registered in state 27; brand.json's is 29",
    });
  });

  it('refuses reserved and repeated slugs, unknown states, nested prefixes and repeated codes', () => {
    const errors = errorsOf(
      checkKit(
        withCompany({
          cities: [
            city('pune', { pincodePrefixes: ['411', '4110'] }),
            city('pune'),
            city('nowhere', { stateCode: '99' }),
            city('search'),
          ],
          serviceLines: [line('waterproofing'), line('waterproofing')],
        }),
        DEV,
      ).findings,
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        'company.json: cities.pune.pincodePrefixes: inside another prefix: 4110',
        'company.json: cities.nowhere.stateCode: 99 is not a state in use',
        'company.json: cities: named twice: pune',
        'company.json: serviceLines: named twice: waterproofing',
      ]),
    );
  });

  it('refuses service lines in an edition without them, and a file of another shape', () => {
    const materials = templateFiles()['providers.env']!.replace(
      /^PLATFORM_EDITION=.*$/m,
      'PLATFORM_EDITION=materials',
    );
    const errors = errorsOf(
      checkKit(withCompany({ cities: [], serviceLines: [line('tiling')] }, materials), DEV)
        .findings,
    );
    expect(errors).toEqual([
      'company.json: serviceLines: the materials edition has no service lines; leave the list empty',
    ]);
    expect(errorsOf(checkKit(withCompany({ cities: [{}] }), DEV).findings)[0]).toMatch(
      /^company\.json: /,
    );
  });
});

describe('providers.env', () => {
  const withProviders = (text: string) => templateWith({ 'providers.env': text });
  const template = templateFiles()['providers.env']!;

  it('needs every provider named, each value one its service takes', () => {
    const errors = errorsOf(
      checkKit(
        withProviders(
          template
            .replace(/^EMAIL_PROVIDER=.*$/m, '')
            .replace('PAYMENTS_PROVIDER=mock', 'PAYMENTS_PROVIDER=stripe')
            .replace('VIDEO_PROVIDER=mock', 'VIDEO_PROVIDER='),
        ),
        DEV,
      ).findings,
    );
    expect(errors).toEqual([
      'providers.env: EMAIL_PROVIDER: not named; choose the provider for e-mail',
      'providers.env: PAYMENTS_PROVIDER: stripe is not one of mock, razorpay',
      'providers.env: VIDEO_PROVIDER: (empty) is not one of mock, google',
    ]);
  });

  it('refuses a bad mode or edition, a malformed or repeated line and a provider nobody reads', () => {
    const { findings } = checkKit(
      withProviders(
        `${template.replace('PLATFORM_MODE=saas', 'PLATFORM_MODE=other').replace(/^PLATFORM_EDITION=.*$/m, 'PLATFORM_EDITION="all"')}\nnot a line\nSMS_PROVIDER=log\nMAPS_PROVIDER=x\nDATABASE_URL=postgres://x\n`,
      ),
      DEV,
    );
    expect(errorsOf(findings)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/line \d+: not KEY=value$/),
        'providers.env: SMS_PROVIDER: named twice',
        'providers.env: PLATFORM_MODE: one of saas, company',
        'providers.env: PLATFORM_EDITION: one of combined, materials, projects',
        'providers.env: MAPS_PROVIDER: no service reads it',
      ]),
    );
    expect(findings).toContainEqual({
      level: 'warning',
      file: 'providers.env',
      message: 'DATABASE_URL: the kit names providers only; other settings go to the deployment',
    });
    expect(hasErrors(findings)).toBe(true);
  });

  it('is refused when missing', () => {
    expect(errorsOf(checkKit(withProviders(null as unknown as string), DEV).findings)).toContain(
      'providers.env: missing',
    );
  });
});
