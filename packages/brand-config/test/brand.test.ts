import { describe, expect, it } from 'vitest';
import { brandConfig } from '../src/brand.config';
import {
  assetUrl,
  brand,
  BRAND_LEGAL_KEYS,
  BRAND_SETTING_KEYS,
  BRAND_THEME_KEYS,
  BrandConfig,
  brandColourProblems,
  brandValue,
  brandWith,
  domainsFor,
  domainsWith,
  fetchBrand,
  fitsBrandField,
  sameColours,
} from '../src/index';

/** A GSTIN's 15th character from its first 14: the GSTN's base-36 Luhn mod N check. */
function gstinCheckDigit(first14: string): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (const [i, char] of [...first14].entries()) {
    const product = chars.indexOf(char) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return chars[(36 - (sum % 36)) % 36]!;
}

describe('brand config', () => {
  it('parses the shipped brand unchanged and exposes domains per environment', () => {
    expect(brand).toEqual(brandConfig);
    expect(domainsFor('development').web).toBe('http://localhost:3000');
  });

  it("lays a deployment's own addresses over the brand's, and keeps the rest (FI-13)", () => {
    expect(domainsWith('staging', {})).toEqual(domainsFor('staging'));
    expect(
      domainsWith('development', {
        web: 'https://demo.example.org',
        pro: undefined,
        seller: '',
        ops: 'https://ops.demo.example.org',
      }),
    ).toEqual({
      ...domainsFor('development'),
      web: 'https://demo.example.org',
      ops: 'https://ops.demo.example.org',
    });
    // The brand's own record is never changed.
    expect(domainsFor('development').web).toBe('http://localhost:3000');
  });

  it("ships a grievance officer's name that is not the role, so 'Officer, {name}' reads once", () => {
    const officer = brandConfig.support.grievanceOfficer;
    expect(officer.designation).toBe('Grievance Officer');
    expect(officer.name.trim().toLowerCase()).not.toBe(officer.designation.trim().toLowerCase());
  });

  it('keeps the PAN the GSTIN carries, and the GSTIN its check digit (TF-02)', () => {
    expect(brand.legal.gstin.slice(2, 12)).toBe(brand.legal.pan);
    expect(gstinCheckDigit(brand.legal.gstin.slice(0, 14))).toBe(brand.legal.gstin[14]);
  });

  it('rejects a malformed GSTIN, an unknown key and a bad sender', () => {
    expect(
      BrandConfig.safeParse({ ...brand, legal: { ...brand.legal, gstin: '123' } }).success,
    ).toBe(false);
    expect(BrandConfig.safeParse({ ...brand, colour: 'red' }).success).toBe(false);
    expect(
      BrandConfig.safeParse({ ...brand, email: { ...brand.email, fromAddress: 'nope' } }).success,
    ).toBe(false);
  });

  it('resolves assets by key and validates theme seeds', () => {
    expect(assetUrl('logo.primary', 'staging')).toBe(
      `${domainsFor('staging').assets}/brand/${brandConfig.assets['logo.primary']}`,
    );
    const badColour = { ...brand.theme, colors: { ...brand.theme.colors, primary: 'green' } };
    expect(BrandConfig.safeParse({ ...brand, theme: badColour }).success).toBe(false);
    expect(BrandConfig.safeParse({ ...brand, assets: { logo: 'x.svg' } }).success).toBe(false);
  });

  it('validates the shape seeds and needs the console surface (ADR-0025 D3)', () => {
    const shape = (patch: object) => ({
      ...brand,
      theme: { ...brand.theme, shape: { ...brand.theme.shape, ...patch } },
    });
    const shadow = (value: string) =>
      shape({ shadows: { ...brand.theme.shape.shadows, sm: value } });
    expect(BrandConfig.safeParse(shadow('inset 0 1px 2px rgb(15 23 42 / 0.08)')).success).toBe(
      true,
    );
    for (const bad of ['0 1px red', '0 1px url(x) rgb(0 0 0 / 1)', '0 1px rgb(0 0 0 / 0.1);}']) {
      expect([bad, BrandConfig.safeParse(shadow(bad)).success]).toEqual([bad, false]);
    }
    expect(BrandConfig.safeParse(shape({ radius: '10px' })).success).toBe(false);
    expect(BrandConfig.safeParse(shape({ radius: '0.5rem' })).success).toBe(true);
    const siteOnly = Object.fromEntries(
      Object.entries(brand.theme).filter(([key]) => key !== 'console'),
    );
    expect(BrandConfig.safeParse({ ...brand, theme: siteOnly }).success).toBe(false);
  });
});

describe('the brand at runtime (R2-75)', () => {
  it('maps every setting to a field whose shipped value fits it', () => {
    expect(BRAND_SETTING_KEYS).toHaveLength(29);
    expect(BRAND_THEME_KEYS).toEqual([
      'brand.theme.colors.primary',
      'brand.theme.colors.secondary',
      'brand.theme.colors.tertiary',
      'brand.theme.colors.neutral',
      'brand.theme.colors.success',
      'brand.theme.colors.warning',
      'brand.theme.colors.danger',
      'brand.theme.colors.clay',
      'brand.theme.colors.paper',
      'brand.theme.colors.surface',
    ]);
    for (const key of BRAND_SETTING_KEYS) {
      expect(fitsBrandField(key, brandValue(brand, key))).toBe(true);
    }
    expect(brandValue(brand, 'brand.legal.gstin')).toBe(brandConfig.legal.gstin);
    expect(brandValue(brand, 'brand.theme.colors.paper')).toBe(brandConfig.theme.paper);
    expect(brandValue(brand, 'brand.theme.colors.surface')).toBe(brandConfig.theme.surface);
    expect(brandValue(brand, 'brand.theme.colors.secondary')).toBe('#c2561a');
    expect(BRAND_LEGAL_KEYS).toEqual([
      'brand.legal.entity_name',
      'brand.legal.gstin',
      'brand.legal.address',
      'brand.legal.pan',
      'brand.legal.cin',
    ]);
  });

  it('lays the values that fit over the shipped brand and leaves it unchanged', () => {
    const next = brandWith(brand, {
      'brand.names.product': 'Tilekart',
      'brand.theme.colors.primary': '#7a2e8e',
      'brand.grievance_officer.name': 'A. Officer',
      'brand.legal.gstin': 'not a gstin',
      'brand.support.phone': 42,
      'brand.names.ops': '<script>',
      'unrelated.key': 'x',
    });
    expect(next.names.product).toBe('Tilekart');
    expect(next.theme.colors.primary).toBe('#7a2e8e');
    expect(next.support.grievanceOfficer.name).toBe('A. Officer');
    expect(next.legal.gstin).toBe(brand.legal.gstin);
    expect(next.support.phone).toBe(brand.support.phone);
    expect(next.names.ops).toBe(brand.names.ops);
    expect(brand.names.product).toBe(brandConfig.names.product);
    expect(BrandConfig.safeParse(next).success).toBe(true);
  });

  it('reads the brand from core-api, and the shipped one when it cannot answer', async () => {
    const asked: string[] = [];
    const answering = async (url: string, init: { next: { revalidate: number } }) => {
      asked.push(`${url} ${init.next.revalidate}`);
      return { ok: true, json: async () => ({ values: { 'brand.names.product': 'Tilekart' } }) };
    };
    const renamed = await fetchBrand(brand, 'http://core-api:4001/', answering);
    expect(renamed.names.product).toBe('Tilekart');
    expect(asked).toEqual(['http://core-api:4001/v1/settings/public 60']);
    const down = async () => {
      throw new Error('unreachable');
    };
    expect(await fetchBrand(brand, 'http://core-api:4001', down)).toBe(brand);
    const failing = async () => ({ ok: false, json: async () => ({}) });
    expect(await fetchBrand(brand, 'http://core-api:4001', failing)).toBe(brand);
    const odd = async () => ({ ok: true, json: async () => ({ values: ['x'] }) });
    expect((await fetchBrand(brand, 'http://core-api:4001', odd)).names.product).toBe(
      brand.names.product,
    );
    expect(await fetchBrand(brand, undefined, answering)).toBe(brand);
  });

  it('tells when two brands share their colours', () => {
    expect(sameColours(brand, brandWith(brand, { 'brand.names.product': 'X' }))).toBe(true);
    expect(sameColours(brand, brandWith(brand, { 'brand.theme.colors.paper': '#ffffff' }))).toBe(
      false,
    );
    expect(sameColours(brand, brandWith(brand, { 'brand.theme.colors.clay': '#000000' }))).toBe(
      false,
    );
    expect(sameColours(brand, brandWith(brand, { 'brand.theme.colors.surface': '#ffffff' }))).toBe(
      false,
    );
  });

  it('refuses runtime colours that would break AA, naming the setting (ADR-0025 Q5)', () => {
    expect(brandColourProblems(brand)).toEqual([]);
    expect(
      brandColourProblems(brandWith(brand, { 'brand.theme.colors.primary': '#7a2e8e' })),
    ).toEqual([]);
    const [secondary] = brandColourProblems(
      brandWith(brand, { 'brand.theme.colors.secondary': '#ff5a36' }),
    );
    expect(secondary).toMatch(/^brand\.theme\.colors\.secondary: #ff5a36 gives its white text/);
    expect(
      brandColourProblems(brandWith(brand, { 'brand.theme.colors.paper': '#c8c8c8' })),
    ).toEqual([expect.stringMatching(/^brand\.theme\.colors\.paper: #c8c8c8 leaves/)]);
    expect(
      brandColourProblems(brandWith(brand, { 'brand.theme.colors.surface': '#a8a8a8' })),
    ).toEqual([expect.stringMatching(/^brand\.theme\.colors\.surface: /)]);
  });

  it('checks a PAN and a CIN', () => {
    expect(fitsBrandField('brand.legal.pan', 'ABCDE1234F')).toBe(true);
    expect(fitsBrandField('brand.legal.pan', 'ABCDE1234')).toBe(false);
    expect(fitsBrandField('brand.legal.cin', 'L17110MH1973PLC019786')).toBe(true);
    expect(fitsBrandField('brand.legal.cin', 'X17110MH1973PLC019786')).toBe(false);
  });
});
