// GST states and union territories (adaptability.md §4.1, D-ADAPT-5; R3-14): the shipped snapshot,
// its lookups by either code, retired codes kept for stored records, and a list in force that
// adds a territory or retires a code.
import { describe, expect, it } from 'vitest';
import { stateName as cityStateName } from '../src/cities';
import {
  addressStateOf,
  GST_STATES,
  gstStateList,
  gstStatesOf,
  PLACE_KINDS,
  stateName,
  stateNameIn,
  type GstState,
} from '../src/gst-states';

describe('the shipped GST state list', () => {
  it('holds the 36 codes in use, 96, 97 and the legacy 25, each once', () => {
    const codes = GST_STATES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toHaveLength(39);
    const list = gstStateList();
    expect(list.inUseOf(PLACE_KINDS)).toHaveLength(36);
    expect(list.find('96')).toMatchObject({ kind: 'foreign', name: 'Foreign Country' });
    expect(list.find('97')).toMatchObject({ kind: 'other_territory', gstinPrefix: '97' });
    expect(list.find('25')).toMatchObject({ legacyOf: '26' });
    // Every address code is unique, and a GSTIN's prefix is its own code.
    const letters = GST_STATES.flatMap((s) => (s.addressCode ? [s.addressCode] : []));
    expect(new Set(letters).size).toBe(letters.length);
    expect(GST_STATES.every((s) => !s.gstinPrefix || s.gstinPrefix === s.code)).toBe(true);
    expect(gstStatesOf(GST_STATES)).toEqual(GST_STATES);
  });

  it('finds a state by its GST code or its address letters', () => {
    const list = gstStateList();
    expect(list.gstCode('KA')).toBe('29');
    expect(list.gstCode(' ka ')).toBe('29');
    expect(list.gstCode('29')).toBe('29');
    expect(list.gstCode('7')).toBe('07');
    expect(list.gstCode('XX')).toBeUndefined();
    expect(list.gstCode('99')).toBeUndefined();
    expect(stateName('29')).toBe('Karnataka');
    expect(stateName('TG')).toBe('Telangana');
    expect(stateName('99')).toBe('99');
    expect(cityStateName('33')).toBe('Tamil Nadu');
    expect(['29', '33'].map(stateName)).toEqual(['Karnataka', 'Tamil Nadu']);
  });

  it('keeps a retired code findable, never offered for a new record', () => {
    const list = gstStateList();
    expect(list.gstCode('25')).toBe('25');
    expect(list.isRetired('25')).toBe(true);
    expect(list.inUse('25')).toBe(false);
    expect(list.inUse('26')).toBe(true);
    // 96 and 97 are places of supply, not states a city or an address is in.
    expect(list.inUse('96')).toBe(true);
    expect(list.inUse('96', PLACE_KINDS)).toBe(false);
    expect(list.inUse('97', PLACE_KINDS)).toBe(false);
  });

  it('reads a list in force that adds a territory and drops a shipped code', () => {
    const added: GstState = {
      code: '39',
      name: 'New Territory',
      kind: 'ut',
      gstinPrefix: '39',
      addressCode: 'NT',
    };
    const inForce = [...GST_STATES.filter((s) => s.code !== '31'), added];
    const list = gstStateList(inForce);
    expect(list.inUse('NT', PLACE_KINDS)).toBe(true);
    expect(list.gstCode('NT')).toBe('39');
    expect(stateNameIn(list, '39')).toBe('New Territory');
    // The shipped code the list dropped still resolves for records made under it.
    expect(list.gstCode('LD')).toBe('31');
    expect(list.isRetired('31')).toBe(true);
    expect(list.inUse('LD')).toBe(false);
    expect(addressStateOf('New Territory', null, list)).toBe('NT');
  });

  it('resolves an address code reused by the list in force to the entry in force', () => {
    // Lakshadweep (31) dropped, and its address letters given to a new code.
    const reused: GstState = {
      code: '40',
      name: 'Lakshadweep Islands',
      kind: 'ut',
      gstinPrefix: '40',
      addressCode: 'LD',
    };
    const list = gstStateList([...GST_STATES.filter((s) => s.code !== '31'), reused]);
    expect(list.gstCode('LD')).toBe('40');
    expect(list.find('LD')?.name).toBe('Lakshadweep Islands');
    expect(list.inUse('LD', PLACE_KINDS)).toBe(true);
    expect(list.isRetired('LD')).toBe(false);
    // The dropped code itself is still found by its digits, as retired.
    expect(list.find('31')?.name).toBe('Lakshadweep');
    expect(list.isRetired('31')).toBe(true);
  });

  it('refuses a settings value that is not a list of states', () => {
    for (const bad of [
      null,
      [],
      'KA',
      [{ code: '29', name: 'Karnataka' }],
      [{ code: '2', name: 'X', kind: 'state' }],
      [{ code: '29', name: 'K', kind: 'state', addressCode: 'ka' }],
      [
        { code: '29', name: 'K', kind: 'state' },
        { code: '29', name: 'K', kind: 'state' },
      ],
    ]) {
      expect(gstStatesOf(bad)).toBeNull();
    }
  });

  it('turns the GST records’ state into an address’s state code', () => {
    expect(addressStateOf('KA')).toBe('KA');
    expect(addressStateOf('OD')).toBe('OR');
    expect(addressStateOf('TS')).toBe('TG');
    expect(addressStateOf('Tamil Nadu')).toBe('TN');
    expect(addressStateOf('TAMIL  NADU')).toBe('TN');
    expect(addressStateOf('', '33')).toBe('TN');
    expect(addressStateOf(null, '7')).toBe('DL');
    // Neither a retired code nor a place outside India is an address's state.
    expect(addressStateOf('Daman and Diu', '25')).toBeNull();
    expect(addressStateOf(null, '96')).toBeNull();
    expect(addressStateOf('Atlantis', null)).toBeNull();
  });
});
