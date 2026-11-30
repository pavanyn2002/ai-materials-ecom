// The Settings console (configuration.md §4.1, R2-72): the form generated per value type and read
// back from it (bps as a percentage, hours as a time, dated starts in India time), the registry's
// groups as navigation, who may do what with a row, and the API's refusals in words.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  areasOf,
  boundsText,
  decisionText,
  draftFrom,
  fieldOf,
  freshnessText,
  groupSlug,
  istToIso,
  isoToIst,
  mayEdit,
  parseScalar,
  parseValue,
  percentToBps,
  problemOf,
  rowMoves,
  rupeesToPaise,
  saveRefusal,
  settingsError,
  settingsPath,
  sourceText,
  typedFrom,
  valueText,
  who,
  type SettingDefinition,
  type SettingType,
} from '../src/lib/settings';
import { DraftFields, ScalarInput, SettingField } from '../src/lib/settings-form';

const NOW = new Date('2026-10-22T06:30:00.000Z'); // 12:00 IST

const definition = (over: Partial<SettingDefinition> = {}): SettingDefinition => ({
  key: 'commerce.samples.max_per_order',
  type: { kind: 'int', min: 1, max: 20 },
  unit: 'count',
  default: 5,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
  policy: null,
  tags: [],
  group: 'Storefront › Samples',
  label: 'Samples per order',
  help: 'Most samples in one checkout.',
  ...over,
});

const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

const BPS: SettingType = { kind: 'bps', min: 0, max: 2_500 };
const AMOUNT: SettingType = { kind: 'paise', min: 0, max: 1_000_000_000_000 };
const DAYS: SettingType = { kind: 'duration', unit: 'days', min: 1, max: 90 };
const HOUR: SettingType = { kind: 'hourOfDay' };
const FLAG: SettingType = { kind: 'boolean' };
const CODE: SettingType = { kind: 'text', maxLength: 6, pattern: '^[A-Z]+$' };
const MODE: SettingType = { kind: 'enum', values: ['auto', 'manual'] };
const HOURS: SettingType = { kind: 'list', of: { kind: 'hourOfDay' }, maxItems: 2 };

describe('a colour (R2-75: the brand)', () => {
  const COLOUR = { kind: 'colour' } as const;
  it('reads the picker’s #rrggbb, lower-cased, and refuses anything else', () => {
    expect(parseScalar(COLOUR, '#7A2E8E')).toEqual({ ok: true, value: '#7a2e8e' });
    expect(parseScalar(COLOUR, 'purple').ok).toBe(false);
    expect(parseScalar(COLOUR, '#7a2e8').ok).toBe(false);
  });

  it('renders a colour picker holding the value', () => {
    const html = renderToStaticMarkup(
      <ScalarInput type={COLOUR} label="Primary" value="#1f5c4a" />,
    );
    expect(html).toContain('type="color"');
    expect(html).toContain('value="#1f5c4a"');
  });
});

describe('a list of records (adaptability.md §4.1: the GST states)', () => {
  const STATES = {
    kind: 'records',
    fields: [
      { name: 'code', type: { kind: 'text', maxLength: 2, pattern: '^\\d{2}$' } },
      { name: 'name', type: { kind: 'text', maxLength: 80 } },
      { name: 'legacyOf', type: { kind: 'text', maxLength: 2 }, optional: true },
    ],
    unique: ['code'],
    maxItems: 2,
  } as SettingType;
  const value = [
    { code: '29', name: 'Karnataka' },
    { code: '25', name: 'Daman and Diu', legacyOf: '26' },
  ];

  it('reads the box as a JSON list of records within the bound', () => {
    expect(parseValue(STATES, [JSON.stringify(value)])).toEqual({ ok: true, value });
    for (const bad of ['', 'not json', '{}', '[1]', JSON.stringify([...value, value[0]])]) {
      expect(parseValue(STATES, [bad]).ok).toBe(false);
    }
  });

  it('says the records by their keys, and what the box takes', () => {
    expect(valueText(STATES, value)).toBe('2 entries: 29, 25');
    expect(valueText(STATES, [])).toBe('None');
    expect(boundsText(STATES)).toBe(
      'A JSON list of up to 2 entries, each with code, name, legacyOf (optional); no two share code.',
    );
  });

  it('renders one box holding the list as JSON, or what was typed', () => {
    const html = renderToStaticMarkup(
      <SettingField definition={{ type: STATES, label: 'States' }} value={value} />,
    );
    expect(html).toContain('<textarea');
    expect(html).toContain('name="value"');
    expect(html).toContain('&quot;Karnataka&quot;');
    const typed = renderToStaticMarkup(
      <SettingField definition={{ type: STATES, label: 'States' }} value="[oops" error="Fix it" />,
    );
    expect(typed).toContain('[oops');
    expect(typed).toContain('Fix it');
  });
});

describe('reading a value by its type', () => {
  it('keeps whole numbers within the bounds', () => {
    const int = { kind: 'int', min: 1, max: 20 } as const;
    expect(parseScalar(int, ' 3 ')).toEqual({ ok: true, value: 3 });
    expect(parseScalar(int, '0').ok).toBe(false);
    expect(parseScalar(int, '21').ok).toBe(false);
    expect(parseScalar(int, '2.5').ok).toBe(false);
    expect(parseScalar(int, '').ok).toBe(false);
    expect(parseScalar({ kind: 'duration', unit: 'days', min: 1, max: 90 }, '14')).toEqual({
      ok: true,
      value: 14,
    });
  });

  it('reads a percentage as basis points, to two decimals', () => {
    expect(percentToBps('12.5')).toBe(1_250);
    expect(percentToBps('0.05')).toBe(5);
    expect(percentToBps('18')).toBe(1_800);
    expect(percentToBps('1.234')).toBeNull();
    expect(percentToBps('-1')).toBeNull();
    expect(percentToBps('.5')).toBe(50);
    expect(percentToBps('5.')).toBe(500);
    expect(percentToBps('.')).toBeNull();
    expect(percentToBps('')).toBeNull();
    expect(parseScalar(BPS as never, '25')).toEqual({ ok: true, value: 2_500 });
    expect(parseScalar(BPS as never, '25.01').ok).toBe(false);
  });

  it('reads rupees as paise by their digits, to two decimals', () => {
    expect(rupeesToPaise('50,000')).toBe(5_000_000);
    expect(rupeesToPaise('₹1,500.5')).toBe(150_050);
    expect(rupeesToPaise('Rs 0.07')).toBe(7);
    expect(rupeesToPaise('0')).toBe(0);
    expect(rupeesToPaise('.5')).toBe(50);
    expect(rupeesToPaise('9999999999999.99')).toBe(999_999_999_999_999);
    expect(rupeesToPaise('1.234')).toBeNull();
    expect(rupeesToPaise('-1')).toBeNull();
    expect(rupeesToPaise('1e5')).toBeNull();
    expect(rupeesToPaise('')).toBeNull();
    expect(parseScalar(AMOUNT as never, '50000')).toEqual({ ok: true, value: 5_000_000 });
    expect(parseScalar(AMOUNT as never, '10000000000.01').ok).toBe(false);
  });

  it('reads an hour of the day from a time, whole hours only', () => {
    expect(parseScalar(HOUR as never, '19:00')).toEqual({ ok: true, value: 19 });
    expect(parseScalar(HOUR as never, '00:00:00')).toEqual({ ok: true, value: 0 });
    expect(parseScalar(HOUR as never, '19:30').ok).toBe(false);
    expect(parseScalar(HOUR as never, '24:00').ok).toBe(false);
  });

  it('reads on/off, text to its pattern and length, and an enum’s values only', () => {
    expect(parseScalar(FLAG as never, 'false')).toEqual({ ok: true, value: false });
    expect(parseScalar(FLAG as never, 'on').ok).toBe(false);
    expect(parseScalar(CODE as never, ' ABC ')).toEqual({ ok: true, value: 'ABC' });
    expect(parseScalar(CODE as never, 'abc').ok).toBe(false);
    expect(parseScalar(CODE as never, 'ABCDEFG').ok).toBe(false);
    expect(parseScalar(CODE as never, '  ').ok).toBe(false);
    expect(parseScalar(MODE as never, 'manual')).toEqual({ ok: true, value: 'manual' });
    expect(parseScalar(MODE as never, 'other').ok).toBe(false);
  });

  it('matches a text pattern against the whole value, as the browser does', () => {
    const loose = { kind: 'text', maxLength: 6, pattern: '[A-Z]+' } as const;
    expect(parseScalar(loose, 'ABC')).toEqual({ ok: true, value: 'ABC' });
    expect(parseScalar(loose, 'aBC').ok).toBe(false);
    const either = { kind: 'text', maxLength: 6, pattern: 'AB|CD' } as const;
    expect(parseScalar(either, 'ABCD').ok).toBe(false);
    expect(parseScalar(either, 'CD').ok).toBe(true);
  });

  it('reads a list from its filled boxes, up to its most items', () => {
    expect(parseValue(HOURS, ['09:00', '', '18:00'])).toEqual({ ok: true, value: [9, 18] });
    expect(parseValue(HOURS, ['', ''])).toEqual({ ok: true, value: [] });
    expect(parseValue(HOURS, ['09:00', '10:00', '11:00']).ok).toBe(false);
    expect(parseValue(HOURS, ['09:15']).ok).toBe(false);
    expect(parseValue(DAYS, [])).toEqual({ ok: false });
  });
});

describe('values in words', () => {
  it('says each type as people read it', () => {
    expect(valueText(BPS, 1_250)).toBe('12.5%');
    expect(valueText(AMOUNT, 5_000_000)).toBe('₹50,000.00');
    expect(valueText(DAYS, 14)).toBe('14 days');
    expect(valueText(DAYS, 1)).toBe('1 day');
    expect(valueText(HOUR, 7)).toBe('07:00 IST');
    expect(valueText(FLAG, true)).toBe('On');
    expect(valueText(FLAG, false)).toBe('Off');
    expect(valueText(MODE, 'auto')).toBe('auto');
    expect(valueText({ kind: 'int', min: 1, max: 9 }, 3)).toBe('3');
    expect(valueText(HOURS, [9, 18])).toBe('09:00 IST, 18:00 IST');
    expect(valueText(HOURS, [])).toBe('None');
    expect(valueText(DAYS, null)).toBe('—');
    expect(valueText(FLAG, 'x')).toBe('—');
  });

  it('says what each field accepts', () => {
    expect(boundsText({ kind: 'int', min: 1, max: 20 })).toBe('A whole number from 1 to 20.');
    expect(boundsText(BPS)).toBe('A percentage from 0% to 25%, up to two decimals.');
    expect(boundsText({ kind: 'paise', min: 0, max: 50_000_00 })).toBe(
      'An amount in rupees from ₹0.00 to ₹50,000.00, up to two decimals.',
    );
    expect(boundsText(DAYS)).toBe('A whole number of days from 1 to 90.');
    expect(boundsText(HOUR)).toBe('A whole hour, India time.');
    expect(boundsText(FLAG)).toBe('On or off.');
    expect(boundsText(CODE)).toBe('Up to 6 characters.');
    expect(boundsText(MODE)).toBe('One of auto, manual.');
    expect(boundsText(HOURS)).toMatch(/^Up to 2 items; .* Each: A whole hour/);
  });

  it('names the source, the people and how a key is decided', () => {
    expect(sourceText({ source: 'default', row: null }, 'usr_me')).toBe('Shipped default');
    expect(
      sourceText(
        {
          source: 'row',
          row: {
            id: 'cfv_1',
            value: 3,
            validFrom: '2026-10-22T06:30:00.000Z',
            activatedBy: 'usr_me',
            activatedAt: '2026-10-22T06:30:00.000Z',
          },
        },
        'usr_me',
      ),
    ).toBe('Set by You, in force since 22 Oct 2026, 12:00 pm');
    expect(who('system', 'usr_me')).toBe('The system');
    // Another person by name where the page found one, else a short label, never the raw id.
    expect(who('usr_other', 'usr_me')).toBe('Staff · ending THER');
    expect(who('usr_other', 'usr_me', new Map([['usr_other', 'Omar Ops']]))).toBe('Omar Ops');
    expect(decisionText(definition())).toBe('One person decides, in force at once.');
    expect(decisionText(definition({ approval: 'two', timing: 'dated', kind: 'statutory' }))).toBe(
      'Two people decide, from a chosen date, with a citation.',
    );
  });
});

describe('India time for dated values', () => {
  it('reads a datetime-local as IST and back', () => {
    expect(istToIso('2026-10-23T09:00')).toBe('2026-10-23T03:30:00.000Z');
    expect(isoToIst('2026-10-23T03:30:00.000Z')).toBe('2026-10-23T09:00');
    expect(istToIso('2026-02-30T09:00')).toBeNull();
    expect(istToIso('23/10/2026 09:00')).toBeNull();
    // A browser may send seconds.
    expect(istToIso('2026-10-23T09:00:30')).toBe('2026-10-23T03:30:30.000Z');
    expect(istToIso('2026-10-23T09:00:75')).toBeNull();
  });
});

describe('a new value from its form', () => {
  it('sends the value, and a trimmed note when there is one', () => {
    expect(
      draftFrom(
        definition(),
        form([
          ['value', '3'],
          ['note', ' fewer '],
        ]),
        NOW,
      ),
    ).toEqual({
      ok: true,
      body: { value: 3, note: 'fewer' },
    });
    expect(draftFrom(definition(), form([['value', '30']]), NOW)).toEqual({
      ok: false,
      error: 'setting_value',
    });
    expect(
      draftFrom(
        definition(),
        form([
          ['value', '3'],
          ['note', 'x'.repeat(501)],
        ]),
        NOW,
      ),
    ).toEqual({
      ok: false,
      error: 'setting_note',
    });
  });

  it('asks a dated key for a start at least five minutes on, in IST', () => {
    const dated = definition({ timing: 'dated', approval: 'two' });
    expect(draftFrom(dated, form([['value', '3']]), NOW)).toEqual({
      ok: false,
      error: 'setting_valid_from',
    });
    expect(
      draftFrom(
        dated,
        form([
          ['value', '3'],
          ['validFrom', '2026-10-22T12:03'],
        ]),
        NOW,
      ),
    ).toEqual({ ok: false, error: 'SETTING_DATE_TOO_SOON' });
    expect(
      draftFrom(
        dated,
        form([
          ['value', '3'],
          ['validFrom', '2026-10-23T00:00'],
        ]),
        NOW,
      ),
    ).toEqual({ ok: true, body: { value: 3, validFrom: '2026-10-22T18:30:00.000Z' } });
  });

  it('asks a statutory key for its citation', () => {
    const statutory = definition({ kind: 'statutory', approval: 'two' });
    expect(draftFrom(statutory, form([['value', '3']]), NOW)).toEqual({
      ok: false,
      error: 'setting_citation',
    });
    expect(
      draftFrom(
        statutory,
        form([
          ['value', '3'],
          ['citation', 'Notification 9/2025'],
        ]),
        NOW,
      ),
    ).toEqual({ ok: true, body: { value: 3, citation: 'Notification 9/2025' } });
  });
});

describe('the generated form', () => {
  it('renders one control per type, filled with the value in force', () => {
    const html = (type: SettingType, value: unknown) =>
      renderToStaticMarkup(<SettingField definition={{ type, label: 'X' }} value={value} />);
    expect(html({ kind: 'int', min: 1, max: 20 }, 5)).toMatch(/type="number".*min="1" max="20"/);
    expect(html({ kind: 'int', min: 1, max: 20 }, 5)).toContain('value="5"');
    expect(html(BPS, 1_250)).toContain('X (%)');
    expect(html(BPS, 1_250)).toContain('value="12.5"');
    expect(html(BPS, 1_250)).toContain('max="25"');
    expect(html(AMOUNT, 5_000_050)).toContain('X (₹)');
    expect(html(AMOUNT, 5_000_050)).toContain('value="50000.50"');
    expect(html(AMOUNT, 5_000_050)).toMatch(/step="0.01" min="0" max="10000000000"/);
    expect(html(DAYS, 14)).toContain('X (days)');
    expect(html(HOUR, 7)).toMatch(/type="time"/);
    expect(html(HOUR, 7)).toContain('value="07:00"');
    expect(html(FLAG, false)).toMatch(/<select[^>]*name="value"/);
    expect(html(MODE, 'auto')).toContain('<option value="manual">manual</option>');
    expect(html(CODE, 'ABC')).toContain('maxLength="6"');
    expect(html(CODE, 'ABC')).toContain('pattern="^[A-Z]+$"');
    const list = html(HOURS, [9]);
    expect(list).toContain('<legend>New value: X</legend>');
    expect(list.match(/name="value"/g)).toHaveLength(2);
    expect(list).toContain('Item 2');
  });

  it('offers an empty choice for an enum without a value', () => {
    expect(
      renderToStaticMarkup(<ScalarInput type={MODE as never} label="Mode" value={undefined} />),
    ).toContain('Choose one');
  });

  it('lets a list of on/off or choices leave its spare boxes empty', () => {
    const flags = renderToStaticMarkup(
      <SettingField
        definition={{ type: { kind: 'list', of: { kind: 'boolean' }, maxItems: 3 }, label: 'X' }}
        value={[true]}
      />,
    );
    expect(flags.match(/<option value=""[^>]*>Leave empty<\/option>/g)).toHaveLength(3);
    const modes = renderToStaticMarkup(
      <SettingField
        definition={{ type: { kind: 'list', of: MODE as never, maxItems: 2 }, label: 'X' }}
        value={[]}
      />,
    );
    expect(modes.match(/Leave empty/g)).toHaveLength(2);
  });

  it('ties a list to its bounds text', () => {
    const html = renderToStaticMarkup(
      <SettingField definition={{ type: HOURS, label: 'X' }} value={[]} />,
    );
    const describedBy = /<fieldset[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
  });

  it('gives a refused save back as typed, the faulty field marked with the reason', () => {
    const typed = typedFrom(
      form([
        ['value', '30'],
        ['citation', ' Notification 9 '],
        ['note', 'more'],
      ]),
    );
    const html = renderToStaticMarkup(
      <DraftFields
        definition={definition({ kind: 'statutory' })}
        value={5}
        now={NOW}
        refused={saveRefusal('setting_value', typed)}
      />,
    );
    expect(html).toContain('value="30"');
    expect(html).not.toContain('value="5"');
    expect(html).toContain('value="Notification 9"');
    expect(html).toContain('value="more"');
    const input = /<input[^>]*aria-invalid="true"[^>]*name="value"[^>]*>/.exec(html)?.[0];
    expect(input).toBeTruthy();
    const errorId = /aria-describedby="([^" ]+-error)/.exec(input!)?.[1];
    expect(errorId).toBeTruthy();
    expect(html).toMatch(new RegExp(`id="${errorId}"[^>]*>.*does not fit this setting`));
    const dated = renderToStaticMarkup(
      <DraftFields
        definition={definition({ timing: 'dated' })}
        value={5}
        now={NOW}
        refused={saveRefusal('SETTING_DATE_TOO_SOON', { ...typed, validFrom: '2026-10-22T12:01' })}
      />,
    );
    expect(dated).toMatch(/aria-invalid="true"[^>]*name="validFrom"[^>]*value="2026-10-22T12:01"/);
  });

  it('gives a refused list back with its filled items', () => {
    const html = renderToStaticMarkup(
      <DraftFields
        definition={definition({ type: HOURS })}
        value={[7]}
        now={NOW}
        refused={saveRefusal('setting_value', {
          value: ['', '09:30'],
          validFrom: '',
          citation: '',
          note: '',
        })}
      />,
    );
    expect(html).toContain('value="09:30"');
    expect(html).not.toContain('value="07:00"');
    expect(html).toMatch(/<fieldset[^>]*aria-describedby="[^"]*-error [^"]*-bounds"/);
  });

  it('asks dated keys for a start and statutory keys for a citation', () => {
    const plain = renderToStaticMarkup(
      <DraftFields definition={definition()} value={5} now={NOW} />,
    );
    expect(plain).not.toContain('validFrom');
    expect(plain).toContain('Citation (optional)');
    const strict = renderToStaticMarkup(
      <DraftFields
        definition={definition({ timing: 'dated', kind: 'statutory' })}
        value={5}
        now={NOW}
      />,
    );
    // C4: the earliest start offered is five minutes on.
    expect(strict).toMatch(/type="datetime-local"[^>]*min="2026-10-22T12:05"/);
    expect(strict).toContain('Starts (IST)');
    expect(strict).toMatch(/required=""[^>]*name="citation"/);
    expect(strict).not.toContain('next version');
    const bound = renderToStaticMarkup(
      <DraftFields
        definition={definition({ timing: 'dated', policy: 'refunds' })}
        value={5}
        now={NOW}
      />,
    );
    expect(bound).toContain('The refunds policy publishes this number');
  });
});

describe('navigation from the registry', () => {
  it('lists areas in order with their groups and counts', () => {
    expect(groupSlug('Storefront › Shared carts')).toBe('storefront-shared-carts');
    expect(
      areasOf([
        { group: 'Storefront › Samples' },
        { group: 'Projects › Updates' },
        { group: 'Storefront › Reorders' },
        { group: 'Storefront › Reorders' },
        { group: 'Brand' },
      ]),
    ).toEqual([
      {
        area: 'Storefront',
        groups: [
          { name: 'Samples', group: 'Storefront › Samples', slug: 'storefront-samples', count: 1 },
          {
            name: 'Reorders',
            group: 'Storefront › Reorders',
            slug: 'storefront-reorders',
            count: 2,
          },
        ],
      },
      {
        area: 'Projects',
        groups: [
          { name: 'Updates', group: 'Projects › Updates', slug: 'projects-updates', count: 1 },
        ],
      },
      { area: 'Brand', groups: [{ name: 'Brand', group: 'Brand', slug: 'brand', count: 1 }] },
    ]);
  });
});

describe('who may do what', () => {
  const admin = {
    userId: 'usr_admin',
    permissions: ['config:read', 'commerce:manage', 'config:activate'],
  };
  const draft = {
    status: 'draft' as const,
    approval: 'two' as const,
    createdBy: 'usr_other',
    activatedBy: null,
    validFrom: '2026-10-23T00:00:00.000Z',
  };

  it('needs the key’s permission, and Finance’s for statutory keys', () => {
    expect(mayEdit(definition(), admin.permissions)).toBe(true);
    expect(mayEdit(definition({ kind: 'statutory' }), admin.permissions)).toBe(false);
    expect(mayEdit(definition(), ['config:read'])).toBe(false);
  });

  it('offers activation only to holders of config:activate, as the step requires', () => {
    const one = { ...draft, approval: 'one' as const };
    expect(
      rowMoves(one, definition(), { userId: 'usr_x', permissions: ['commerce:manage'] }, NOW),
    ).toMatchObject({ activate: false, reject: false });
    expect(rowMoves(one, definition(), admin, NOW)).toMatchObject({ activate: true });
  });

  it('lets a second person activate or reject a two-person draft, never its author', () => {
    expect(rowMoves(draft, definition(), admin, NOW)).toEqual({
      activate: true,
      reject: true,
      withdraw: false,
      ownDraft: false,
    });
    expect(rowMoves({ ...draft, createdBy: 'usr_admin' }, definition(), admin, NOW)).toEqual({
      activate: false,
      reject: true,
      withdraw: true,
      ownDraft: true,
    });
    expect(
      rowMoves(draft, definition(), { userId: 'usr_x', permissions: ['commerce:manage'] }, NOW),
    ).toMatchObject({ activate: false, reject: false });
  });

  it('withdraws an active row only before it starts, by someone other than its activator', () => {
    const active = { ...draft, status: 'active' as const, activatedBy: 'usr_other' };
    expect(rowMoves(active, definition(), admin, NOW).withdraw).toBe(true);
    expect(
      rowMoves({ ...active, activatedBy: 'usr_admin' }, definition(), admin, NOW).withdraw,
    ).toBe(false);
    expect(
      rowMoves({ ...active, validFrom: '2026-10-01T00:00:00.000Z' }, definition(), admin, NOW)
        .withdraw,
    ).toBe(false);
    expect(rowMoves({ ...active, status: 'rejected' }, definition(), admin, NOW)).toEqual({
      activate: false,
      reject: false,
      withdraw: false,
      ownDraft: false,
    });
  });
});

describe('after an action', () => {
  it('maps the API’s refusals to the console’s words', () => {
    expect(settingsError({ error: { code: 'SECOND_PERSON_REQUIRED' } })).toBe(
      'SECOND_PERSON_REQUIRED',
    );
    expect(settingsError({ error: { code: 'INVALID_TRANSITION' } })).toBe('setting_state');
    expect(settingsError(undefined)).toBe('failed');
    expect(errorText('SECOND_PERSON_REQUIRED')).toMatch(/your own change.*second person/);
    expect(errorText('SETTING_INVALID')).toMatch(/does not fit/);
    expect(errorText('SETTING_DATE_TOO_SOON')).toMatch(/five minutes/);
    expect(errorText('SETTING_CONFLICT')).toMatch(/already starts at that moment/);
    expect(errorText('SETTING_IN_FORCE')).toMatch(/already in force/);
    expect(errorText('setting_state')).toMatch(/already been decided/);
    expect(errorText('setting_citation')).toMatch(/cites/);
    expect(noticeText('setting_saved')).toMatch(/in force now/);
    expect(noticeText('setting_drafted')).toMatch(/Another admin activates it/);
  });

  it('names the problem core-api found with a value, and the field it is about', () => {
    const invalid = (problems: string[]) => ({
      error: { code: 'SETTING_INVALID', message: 'x', details: { problems } },
    });
    expect(problemOf(invalid(['must be between 0 and 2500']))).toBe('bounds');
    expect(problemOf(invalid(['item 2 must be a whole number']))).toBe('bounds');
    expect(problemOf(invalid(['is not in the format']))).toBe('format');
    expect(problemOf(invalid(['must be 1 to 6 characters']))).toBe('length');
    expect(problemOf(invalid(['must be one of auto, manual']))).toBe('choice');
    expect(problemOf(invalid(['holds at most 2 items']))).toBe('items');
    expect(problemOf(invalid(['citation is required']))).toBe('citation');
    expect(problemOf(invalid(['validFrom is only for dated settings']))).toBe('start');
    expect(problemOf(invalid(['this setting needs a scope']))).toBe('scope');
    expect(problemOf(invalid(['something new']))).toBeUndefined();
    expect(problemOf({ error: { code: 'SETTING_DRAFTS_LIMIT' } })).toBeUndefined();
    expect(problemOf(undefined)).toBeUndefined();

    expect(fieldOf('SETTING_INVALID', 'bounds')).toBe('value');
    expect(fieldOf('SETTING_INVALID', 'citation')).toBe('citation');
    expect(fieldOf('SETTING_INVALID', 'start')).toBe('validFrom');
    expect(fieldOf('SETTING_INVALID', 'scope')).toBeNull();
    expect(fieldOf('SETTING_CONFLICT')).toBe('validFrom');
    expect(fieldOf('setting_note')).toBe('note');
    expect(fieldOf('SETTING_DRAFTS_LIMIT')).toBeNull();

    const typed = { value: ['30'], validFrom: '', citation: '', note: '' };
    expect(saveRefusal('SETTING_INVALID', typed, 'bounds')).toEqual({
      message:
        'That value does not fit this setting. Check it against the limits shown. It is outside the limits under the box.',
      field: 'value',
      typed,
    });
  });

  it('says why a save or step was refused, including limits and outages', () => {
    expect(errorText('SETTING_DRAFTS_LIMIT')).toMatch(/most drafts of this setting waiting/);
    expect(errorText('RATE_LIMITED')).toMatch(/Too many tries/);
    expect(errorText('settings_unavailable')).toMatch(/Settings are unavailable/);
  });

  it('says how fresh the values in force are', () => {
    expect(freshnessText(null)).toMatch(/has not loaded/);
    expect(freshnessText(20_000)).toMatch(/less than a minute ago/);
    expect(freshnessText(60_000)).toMatch(/ 1 minute ago/);
    expect(freshnessText(185_000)).toMatch(/ 3 minutes ago/);
  });

  it('returns only to console paths', () => {
    expect(settingsPath('/settings/storefront-samples')).toBe('/settings/storefront-samples');
    expect(settingsPath('/settings/history/commerce.samples.max_per_order')).toBe(
      '/settings/history/commerce.samples.max_per_order',
    );
    expect(settingsPath('https://evil.example/settings')).toBe('/settings');
    expect(settingsPath('/settings/../admin')).toBe('/settings');
    expect(settingsPath('//evil.example')).toBe('/settings');
    expect(settingsPath(null)).toBe('/settings');
  });
});
