// Filling the application from the GST records (gst-services.md §3, G1): an active GSTIN's
// legal name and registered address go into the form, the state as the form's two-letter code; a
// cancelled, suspended or unknown GSTIN, or the records being down, fills nothing and says why.
import { describe, expect, it } from 'vitest';
import {
  fillQuery,
  fromGst,
  gstFill,
  gstFillText,
  gstinFrom,
  kept,
  stateField,
  type GstinRecord,
} from '../src/lib/account/gst-fill';

const GSTIN = '29ABCDE1234F1Z5';

const record = (overrides: Partial<GstinRecord> = {}): GstinRecord => ({
  gstin: GSTIN,
  status: 'active',
  legalName: 'ABCDE Enterprises Private Limited',
  tradeName: 'ABCDE Traders',
  address: {
    line1: '1234 Industrial Area',
    line2: null,
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560058',
  },
  stateCode: '29',
  ...overrides,
});

describe('gstinFrom', () => {
  it('takes a GSTIN however it was typed, and nothing else', () => {
    expect(gstinFrom(' 29abcde1234f1z5 ')).toBe(GSTIN);
    expect(gstinFrom('29 ABCDE 1234 F1Z5')).toBe(GSTIN);
    expect(gstinFrom('29ABCDE1234F1X5')).toBeNull();
    expect(gstinFrom(null)).toBeNull();
  });
});

describe('stateField', () => {
  it('maps the records’ state to the form’s two-letter code', () => {
    expect(stateField('KA', '29')).toBe('KA');
    expect(stateField('ka')).toBe('KA');
    expect(stateField('Karnataka')).toBe('KA');
    expect(stateField('tamil nadu')).toBe('TN');
    // The portal's other spellings of a code.
    expect(stateField('OD')).toBe('OR');
    expect(stateField('TS')).toBe('TG');
  });

  it('falls back to the GSTIN’s state code, else nothing', () => {
    expect(stateField(null, '27')).toBe('MH');
    expect(stateField('Somewhere', '7')).toBe('DL');
    expect(stateField('', '99')).toBeNull();
    expect(stateField(undefined, null)).toBeNull();
  });
});

describe('gstFill', () => {
  it('fills an active GSTIN’s legal name, address and PAN', () => {
    const fill = gstFill(GSTIN, { status: 200, record: record() });
    expect(fill).toEqual({
      outcome: 'filled',
      gstin: GSTIN,
      values: {
        legalName: 'ABCDE Enterprises Private Limited',
        addressLine1: '1234 Industrial Area',
        addressLine2: '',
        addressCity: 'Bengaluru',
        addressState: 'KA',
        addressPincode: '560058',
      },
      tradeName: 'ABCDE Traders',
      pan: 'ABCDE1234F',
    });
    expect(fromGst(fill, 'legalName')).toBe(true);
    // An area the records lack is emptied, not said to come from them.
    expect(fromGst(fill, 'addressLine2')).toBe(false);
    expect(fromGst(null, 'legalName')).toBe(false);
  });

  it('maps a state given by name or only by the GSTIN', () => {
    const named = record({ address: { ...record().address!, state: 'Maharashtra' } });
    expect(gstFill(GSTIN, { status: 200, record: named }).values.addressState).toBe('MH');
    const unnamed = record({ address: { ...record().address!, state: '' }, stateCode: '33' });
    expect(gstFill(GSTIN, { status: 200, record: unnamed }).values.addressState).toBe('TN');
  });

  it('fills nothing for a GSTIN that is not active', () => {
    for (const status of ['cancelled', 'suspended', 'not_found'] as const) {
      const fill = gstFill(GSTIN, { status: 200, record: record({ status }) });
      expect(fill).toEqual({
        outcome: status,
        gstin: GSTIN,
        values: {},
        tradeName: null,
        pan: null,
      });
    }
  });

  it('says why a lookup failed', () => {
    expect(gstFill('29ABC', null).outcome).toBe('malformed');
    expect(gstFill(GSTIN, { status: 400 }).outcome).toBe('malformed');
    expect(gstFill(GSTIN, { status: 429 }).outcome).toBe('busy');
    expect(gstFill(GSTIN, { status: 503 }).outcome).toBe('unavailable');
    expect(gstFill(GSTIN, { status: 500 }).outcome).toBe('failed');
    const empty = record({ legalName: null, address: null });
    expect(gstFill(GSTIN, { status: 200, record: empty }).outcome).toBe('failed');
  });
});

describe('gstFillText', () => {
  it('names what came from the records', () => {
    const { text, refused } = gstFillText(gstFill(GSTIN, { status: 200, record: record() }), 'en');
    expect(refused).toBe(false);
    expect(text).toMatch(/^Filled from the GST records: legal name and registered address\./);
    expect(text).toMatch(/It trades as ABCDE Traders\.$/);
  });

  it('refuses a GSTIN that is not active, with its status', () => {
    const cancelled = gstFill(GSTIN, { status: 200, record: record({ status: 'cancelled' }) });
    expect(gstFillText(cancelled, 'en')).toEqual({
      refused: true,
      text: 'This GSTIN is cancelled on the GST portal; use an active one.',
    });
    const suspended = gstFill(GSTIN, { status: 200, record: record({ status: 'suspended' }) });
    expect(gstFillText(suspended, 'en').text).toBe(
      'This GSTIN is suspended on the GST portal; use an active one.',
    );
    expect(gstFillText(gstFill(GSTIN, { status: 503 }), 'en').text).toMatch(
      /unavailable just now\. Type the details yourself/,
    );
  });

  it('says what to do for each other refusal', () => {
    const unknown = gstFill(GSTIN, { status: 200, record: record({ status: 'not_found' }) });
    const said = (fill: ReturnType<typeof gstFill>) => gstFillText(fill, 'en');
    expect(said(unknown)).toEqual({
      refused: true,
      text: 'This GSTIN is not on the GST portal; check it, or use an active one.',
    });
    expect(said(gstFill('29ABC', null)).text).toMatch(/^That is not a GSTIN/);
    expect(said(gstFill(GSTIN, { status: 429 })).text).toMatch(/^Too many lookups/);
    expect(said(gstFill(GSTIN, { status: 500 })).text).toMatch(/could not be read just now/);
    const nameOnly = record({ tradeName: null, address: null });
    expect(said(gstFill(GSTIN, { status: 200, record: nameOnly }))).toEqual({
      refused: false,
      text: 'Filled from the GST records: legal name. Check them and change anything that is not right before you save.',
    });
  });
});

describe('fillQuery and kept', () => {
  it('keeps the named values, joined, and never the PAN', () => {
    const form = new FormData();
    form.set('gstin', ' 29abcde1234f1z5 ');
    form.set('pan', 'ABCDE1234F');
    form.set('legalName', '');
    form.append('trades', 'tiling');
    form.append('trades', 'painting');
    expect(fillQuery(form, ['gstin', 'legalName', 'trades'])).toEqual({
      gst: 'fill',
      gstin: '29abcde1234f1z5',
      trades: 'tiling,painting',
    });
  });

  it('reads a value back from the page’s address', () => {
    expect(kept({ gstin: GSTIN }, 'gstin')).toBe(GSTIN);
    expect(kept({ trades: ['a', 'b'] }, 'trades')).toBe('a');
    expect(kept({}, 'gstin')).toBeUndefined();
  });
});
