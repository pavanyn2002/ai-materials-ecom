// Custom fields in Ops (adaptability.md §6.1, R3-25): values read by type, shown in words and as
// form values, core-api's refusals in words, a list's filters from its URL, the CSV columns, and the
// structured definition form read into the register's draft.
import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/lib/csv';
import {
  changedFields,
  changeText,
  CUSTOM_RECORDS,
  customCsvColumns,
  customFieldDraftFrom,
  filtersFrom,
  formStartOf,
  inputName,
  inputValue,
  optionValueOf,
  pageQuery,
  paiseOf,
  rangeFilter,
  readOptions,
  readPosition,
  readTranslations,
  readValue,
  recordTypeOf,
  startName,
  typedOf,
  valuesFrom,
  valueText,
  writeProblems,
  type CustomFieldDef,
  type FieldChange,
} from '../src/lib/custom-fields';
import { errorText } from '../src/lib/messages';
import { MODULES } from '../src/modules';

const def = (over: Partial<CustomFieldDef> = {}): CustomFieldDef => ({
  key: 'projects.plot_area',
  field: 'plot_area',
  itemId: 'cfi_01HZY3K6V8Q9R2S3T4U5V6W7X8',
  revision: 1,
  label: 'Plot area',
  labels: {},
  help: null,
  position: 500,
  type: 'decimal',
  validation: {
    required: false,
    min: null,
    max: null,
    minLength: null,
    maxLength: null,
    options: [],
    maxItems: null,
    pattern: null,
  },
  personalData: 'none',
  serviceCodes: [],
  requiredWhen: [],
  filterable: true,
  exportable: true,
  writable: true,
  ...over,
});

const withValidation = (type: CustomFieldDef['type'], v: Partial<CustomFieldDef['validation']>) =>
  def({ type, validation: { ...def().validation, ...v } });

const FACING = def({
  field: 'facing',
  label: 'Facing',
  type: 'select',
  validation: {
    ...def().validation,
    options: [
      { value: 'east', label: 'East', labels: {} },
      { value: 'west', label: 'West', labels: {} },
    ],
  },
});
const AMENITIES = def({
  field: 'amenities',
  label: 'Amenities',
  type: 'multiselect',
  validation: {
    ...def().validation,
    options: [
      { value: 'lift', label: 'Lift', labels: {} },
      { value: 'gym', label: 'Gym', labels: {} },
    ],
    maxItems: 1,
  },
});

const formOf = (entries: Record<string, string | string[]>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(entries)) {
    for (const v of Array.isArray(value) ? value : [value]) form.append(name, v);
  }
  return form;
};

describe('a value read from a form (§6.1)', () => {
  it('clears when empty, unless the field is required', () => {
    expect(readValue(def(), ['  '])).toEqual({ ok: true, value: null });
    expect(readValue(withValidation('text', { required: true }), [])).toEqual({
      ok: false,
      problem: 'required',
    });
  });

  it('reads numbers, whole numbers and their limits', () => {
    expect(readValue(def(), ['1,200.5'])).toEqual({ ok: true, value: 1200.5 });
    expect(readValue(def(), ['12a'])).toEqual({ ok: false, problem: 'number' });
    expect(readValue(def({ type: 'integer' }), ['2.5'])).toEqual({ ok: false, problem: 'whole' });
    expect(readValue(withValidation('integer', { min: 1, max: 9 }), ['10'])).toEqual({
      ok: false,
      problem: 'range',
    });
    // Too many digits for a number: Infinity, which JSON would send as null (a clear).
    expect(readValue(def(), ['9'.repeat(400)])).toEqual({ ok: false, problem: 'number' });
  });

  it('reads money in rupees as paise', () => {
    expect(readValue(def({ type: 'money' }), ['₹ 1,500.5'])).toEqual({ ok: true, value: 150050 });
    expect(readValue(def({ type: 'money' }), ['1.234'])).toEqual({ ok: false, problem: 'number' });
    expect(paiseOf('-2.05')).toBe(-205);
    expect(paiseOf('abc')).toBeNull();
  });

  it('reads text by its length and pattern', () => {
    const pin = withValidation('text', { pattern: '^\\d{6}$', minLength: 2 });
    expect(readValue(pin, ['560038'])).toEqual({ ok: true, value: '560038' });
    expect(readValue(pin, ['56003x'])).toEqual({ ok: false, problem: 'format' });
    expect(readValue(withValidation('text', { maxLength: 3 }), ['abcd'])).toEqual({
      ok: false,
      problem: 'length',
    });
  });

  it('reads yes or no, choices, dates and PIN codes', () => {
    expect(readValue(def({ type: 'boolean' }), ['false'])).toEqual({ ok: true, value: false });
    expect(readValue(def({ type: 'boolean' }), ['true'])).toEqual({ ok: true, value: true });
    expect(readValue(def({ type: 'boolean' }), ['maybe'])).toEqual({
      ok: false,
      problem: 'choice',
    });
    expect(readValue(FACING, ['east'])).toEqual({ ok: true, value: 'east' });
    expect(readValue(FACING, ['north'])).toEqual({ ok: false, problem: 'choice' });
    expect(readValue(AMENITIES, ['lift'])).toEqual({ ok: true, value: ['lift'] });
    expect(readValue(AMENITIES, ['lift', 'gym'])).toEqual({ ok: false, problem: 'range' });
    expect(readValue(def({ type: 'date' }), ['2026-10-27'])).toEqual({
      ok: true,
      value: '2026-10-27',
    });
    expect(readValue(def({ type: 'date' }), ['27/10/2026'])).toEqual({
      ok: false,
      problem: 'date',
    });
    expect(readValue(def({ type: 'pincode' }), ['060038'])).toEqual({
      ok: false,
      problem: 'format',
    });
    expect(readValue(def({ type: 'email' }), ['A@B.in'])).toEqual({ ok: true, value: 'A@B.in' });
  });

  it('reads every field of a form, reporting each problem', () => {
    const form = formOf({ [inputName('plot_area')]: '1200', [inputName('amenities')]: 'gym' });
    expect(valuesFrom([def(), AMENITIES], form)).toEqual({
      ok: true,
      values: { plot_area: 1200, amenities: ['gym'] },
    });
    expect(valuesFrom([def()], formOf({ [inputName('plot_area')]: 'x' }))).toEqual({
      ok: false,
      problems: { plot_area: 'number' },
    });
  });

  it('saves only the fields the form showed and changed', () => {
    const NOTE = def({ field: 'note', label: 'Note', type: 'text' });
    const form = formOf({
      // Shown and changed.
      [startName('plot_area')]: JSON.stringify(['1200']),
      [inputName('plot_area')]: '1300',
      // Shown, ticks in another order: unchanged.
      [startName('amenities')]: JSON.stringify(['lift', 'gym']),
      [inputName('amenities')]: ['gym', 'lift'],
      // `note` was not in the form (made writable since): never cleared.
    });
    expect(changedFields([def(), AMENITIES, NOTE], form).map((d) => d.field)).toEqual([
      'plot_area',
    ]);
    const cleared = formOf({ [startName('plot_area')]: JSON.stringify(['1200']) });
    expect(changedFields([def()], cleared).map((d) => d.field)).toEqual(['plot_area']);
    const broken = formOf({ [startName('plot_area')]: '{', [inputName('plot_area')]: ' ' });
    expect(changedFields([def()], broken)).toEqual([]);
  });
});

describe('a value shown (§6.1)', () => {
  it('in words: money, yes or no, choices and numbers', () => {
    expect(valueText(def({ type: 'money' }), 150050)).toContain('1,500.50');
    expect(valueText(def({ type: 'boolean' }), true)).toBe('Yes');
    expect(valueText(def({ type: 'boolean' }), false)).toBe('No');
    expect(valueText(FACING, 'west')).toBe('West');
    expect(valueText(AMENITIES, ['lift', 'gym'])).toBe('Lift, Gym');
    expect(valueText(def(), 1200)).toBe('1,200');
    expect(valueText(def({ type: 'text' }), 'Corner plot')).toBe('Corner plot');
    expect(valueText(def(), null)).toBe('');
  });

  it('as a form value: money back in rupees', () => {
    expect(inputValue(def({ type: 'money' }), 150050)).toEqual(['1500.50']);
    expect(inputValue(def({ type: 'money' }), -20000)).toEqual(['-200']);
    expect(inputValue(AMENITIES, ['lift'])).toEqual(['lift']);
    expect(inputValue(def({ type: 'boolean' }), false)).toEqual(['false']);
    expect(inputValue(def(), undefined)).toEqual([]);
  });

  it("puts core-api's refusals in words, by field", () => {
    const invalid = {
      error: { details: { problems: { plot_area: 'at least 1', '': 'too big' } } },
    };
    expect(writeProblems([def()], invalid)).toEqual(['Plot area: at least 1', 'too big']);
    const forbidden = { error: { details: { fields: ['plot_area', 'other'] } } };
    expect(writeProblems([def()], forbidden)).toEqual([
      'Plot area: you cannot change it',
      'other: you cannot change it',
    ]);
    expect(writeProblems([def()], undefined)).toEqual([]);
    expect(errorText('CUSTOM_FIELD_INVALID')).toMatch(/do not fit/);
    expect(errorText('CUSTOM_FIELDS_UNAVAILABLE')).toMatch(/unavailable/);
  });
});

describe("a list's filters (§6.1)", () => {
  const TEXT = def({ field: 'survey', label: 'Survey number', type: 'text' });

  it('reads ranges, values, several values and ticked choices from the URL', () => {
    const { filters, problems } = filtersFrom([def(), TEXT, FACING, AMENITIES], {
      'f.plot_area.min': '1000',
      'f.plot_area.max': '2000',
      'f.survey': 'S-12',
      'f.plot_area': 'ignored',
      'f.facing': ['east', 'west'],
      'f.amenities': ['lift'],
    });
    expect(problems).toEqual([]);
    expect(filters).toEqual([
      { field: 'plot_area', op: 'gte', value: 1000 },
      { field: 'plot_area', op: 'lte', value: 2000 },
      { field: 'survey', op: 'eq', value: 'S-12' },
      { field: 'facing', op: 'in', value: ['east', 'west'] },
      { field: 'amenities', op: 'has', value: ['lift'] },
    ]);
  });

  it('names a value that does not fit, and skips fields not filterable', () => {
    const hidden = def({ field: 'hidden', filterable: false });
    const { filters, problems } = filtersFrom([def(), FACING, hidden], {
      'f.plot_area.min': 'lots',
      'f.facing': ['east', 'north'],
      'f.hidden': '1',
    });
    expect(filters).toEqual([]);
    expect(problems).toEqual(['Plot area', 'Facing']);
    const many = Array.from({ length: 51 }, () => 'east');
    expect(filtersFrom([FACING], { 'f.facing': many })).toEqual({
      filters: [],
      problems: ['Facing'],
    });
  });

  it('keeps the filters on the next page', () => {
    expect(pageQuery({ 'f.a': ['x', 'y'], other: 'z', after: 'old' }, 'prj_2')).toBe(
      'f.a=x&f.a=y&after=prj_2',
    );
    expect(rangeFilter({ type: 'date' })).toBe(true);
    expect(rangeFilter({ type: 'select' })).toBe(false);
  });

  it('exports the id and the exportable fields', () => {
    const csv = toCsv(
      customCsvColumns([
        def({ type: 'money' }),
        def({ field: 'note', label: 'Note', type: 'text', exportable: false }),
        AMENITIES,
        def({ field: 'ok', label: 'Ok', type: 'boolean' }),
      ]),
      [
        { id: 'prj_1', values: { plot_area: 150050, amenities: ['lift', 'gym'], ok: true } },
        { id: 'prj_2', values: {} },
      ],
    );
    expect(csv).toBe('Id,Plot area,Amenities,Ok\r\nprj_1,1500.50,lift; gym,yes\r\nprj_2,,,\r\n');
  });
});

describe('the definition form (§6.1)', () => {
  const PLOT = {
    recordType: 'projects',
    field: 'plot_area',
    label: 'Plot area',
    'label.hi': 'प्लॉट क्षेत्र',
    'label.kn': '',
    help: 'In square feet',
    type: 'decimal',
    min: '0',
    max: '100000',
    personalData: 'none',
    staffRead: 'projects:read',
    staffWrite: 'projects:manage',
    customer: 'write',
    vendor: 'read',
    serviceCodes: 'solar_rooftop, solar_water',
    requiredWhen: '',
    filterable: 'on',
    exportable: 'on',
    note: 'For solar sizing',
  };

  it('reads a field into the register’s draft', () => {
    expect(customFieldDraftFrom(formOf(PLOT))).toEqual({
      ok: true,
      draft: {
        kind: 'custom_field',
        key: 'projects.plot_area',
        body: {
          label: 'Plot area',
          labels: { hi: 'प्लॉट क्षेत्र' },
          help: 'In square feet',
          position: 500,
          type: 'decimal',
          validation: { required: false, min: 0, max: 100000 },
          personalData: 'none',
          staffRead: ['projects:read'],
          staffWrite: ['projects:manage'],
          audiences: { customer: 'write', vendor: 'read' },
          serviceCodes: ['solar_rooftop', 'solar_water'],
          requiredWhen: [],
          filterable: true,
          exportable: true,
          exposeInEvents: false,
        },
        note: 'For solar sizing',
      },
    });
  });

  it("keeps money's limits in paise, text's length and pattern, and choices' options", () => {
    const money = customFieldDraftFrom(formOf({ ...PLOT, type: 'money', min: '10.5', max: '' }));
    expect(money.ok && money.draft.body.validation).toEqual({ required: false, min: 1050 });
    const text = customFieldDraftFrom(
      formOf({
        ...PLOT,
        type: 'text',
        minLength: '2',
        maxLength: '6',
        pattern: '^\\d{6}$',
        required: 'on',
      }),
    );
    expect(text.ok && text.draft.body.validation).toEqual({
      required: true,
      minLength: 2,
      maxLength: 6,
      pattern: '^\\d{6}$',
    });
    const multi = customFieldDraftFrom(
      formOf({ ...PLOT, type: 'multiselect', options: 'East facing\nw = West', maxItems: '2' }),
    );
    expect(multi.ok && multi.draft.body.validation).toEqual({
      required: false,
      options: [
        { value: 'east_facing', label: 'East facing', labels: {} },
        { value: 'w', label: 'West', labels: {} },
      ],
      maxItems: 2,
    });
  });

  it('takes a new revision’s key as given', () => {
    const rest = Object.fromEntries(
      Object.entries(PLOT).filter(([name]) => name !== 'recordType' && name !== 'field'),
    );
    const read = customFieldDraftFrom(
      formOf({ ...rest, key: 'quick_jobs.plot_area', vendor: 'none' }),
    );
    expect(read.ok && read.draft.key).toBe('quick_jobs.plot_area');
    expect(customFieldDraftFrom(formOf({ ...rest, key: 'projects.plot_area.x' }))).toEqual({
      ok: false,
      error: 'field_name',
    });
  });

  it('carries the translations the form has no control for into the new revision', () => {
    const body = {
      label: 'Facing',
      labels: { hi: 'दिशा', ta: 'திசை' },
      type: 'select',
      validation: {
        options: [
          { value: 'east', label: 'East', labels: { hi: 'पूर्व', kn: 'ಪೂರ್ವ' } },
          { value: 'west', label: 'West', labels: {} },
        ],
      },
    };
    const start = formStartOf(body);
    expect(readTranslations(String(start.translations))).toEqual({
      labels: { ta: 'திசை' },
      options: { east: { hi: 'पूर्व', kn: 'ಪೂರ್ವ' } },
    });
    const read = customFieldDraftFrom(
      formOf({
        ...PLOT,
        type: 'select',
        options: 'east = East\nnorth = North',
        'label.hi': '',
        translations: String(start.translations),
      }),
    );
    expect(read.ok && read.draft.body.labels).toEqual({ ta: 'திசை' });
    expect(read.ok && read.draft.body.validation).toMatchObject({
      options: [
        { value: 'east', label: 'East', labels: { hi: 'पूर्व', kn: 'ಪೂರ್ವ' } },
        { value: 'north', label: 'North', labels: {} },
      ],
    });
    expect(readTranslations('{')).toEqual({ labels: {}, options: {} });
    expect(
      readTranslations(JSON.stringify({ labels: { hi: 'x', bad1: 'y' }, options: { 'A B': {} } })),
    ).toEqual({ labels: {}, options: {} });
  });

  it.each([
    [{ recordType: 'invoices' }, 'field_record'],
    [{ field: 'Plot' }, 'field_name'],
    [{ label: '' }, 'field_label'],
    [{ 'label.kn': 'x'.repeat(81) }, 'field_label'],
    [{ help: 'x'.repeat(301) }, 'field_label'],
    [{ type: 'colour' }, 'field_type'],
    [{ personalData: '' }, 'field_personal'],
    [{ min: '5', max: '1' }, 'field_limits'],
    [{ min: 'many' }, 'field_limits'],
    [{ type: 'text', minLength: '9', maxLength: '2' }, 'field_limits'],
    [{ type: 'text', maxLength: '1.5' }, 'field_limits'],
    [{ type: 'text', pattern: '.*' }, 'field_limits'],
    [{ type: 'select', options: '' }, 'field_options'],
    [{ type: 'multiselect', options: 'A', maxItems: '0' }, 'field_limits'],
    [{ staffRead: '' }, 'field_permissions'],
    [{ staffWrite: 'everyone' }, 'field_permissions'],
    [{ customer: 'all' }, 'field_audience'],
    [{ recordType: 'crm_leads', customer: 'read', vendor: 'none' }, 'field_audience'],
    [{ recordType: 'support_tickets', customer: 'none', vendor: 'none' }, 'field_services'],
    [{ serviceCodes: 'Solar' }, 'field_services'],
    [{ requiredWhen: 'In Review' }, 'field_states'],
    [{ note: 'x'.repeat(501) }, 'field_note'],
  ])('refuses %o as %s', (over, error) => {
    expect(customFieldDraftFrom(formOf({ ...PLOT, ...over }))).toEqual({ ok: false, error });
  });

  it('reads options as labels or value = Label, refusing repeats and bad values', () => {
    expect(readOptions('a = A\n\nB')).toEqual({
      ok: true,
      value: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    });
    expect(readOptions('A\na = Again')).toEqual({ ok: false, error: 'field_options' });
    expect(readOptions('पूर्व')).toEqual({ ok: false, error: 'field_options' });
    expect(optionValueOf(' North-East! ')).toBe('north_east');
  });

  it('starts a new revision from the body in force', () => {
    const start = formStartOf({
      label: 'Fee',
      labels: { hi: 'शुल्क' },
      type: 'money',
      validation: { required: true, min: 1050, options: [{ value: 'a', label: 'A' }] },
      personalData: 'direct',
      staffRead: ['projects:read'],
      staffWrite: [],
      audiences: { customer: 'read' },
      serviceCodes: ['solar_rooftop'],
      filterable: true,
    });
    expect(start).toMatchObject({
      label: 'Fee',
      'label.hi': 'शुल्क',
      'label.kn': '',
      type: 'money',
      required: true,
      min: '10.5',
      max: '',
      options: 'a = A',
      personalData: 'direct',
      staffRead: 'projects:read',
      staffWrite: '',
      customer: 'read',
      vendor: 'none',
      serviceCodes: 'solar_rooftop',
      filterable: true,
      exportable: false,
    });
    expect(formStartOf(null)).toEqual({});
    expect(formStartOf({ label: 'X' })).toMatchObject({ label: 'X', options: '' });
  });

  it('keeps what a refused form had typed', () => {
    const form = formOf({ label: 'Plot', options: ['a', 'b'], $ACTION_ID_1: 'x' });
    expect(typedOf(form)).toEqual({ label: ['Plot'], options: ['a', 'b'] });
  });
});

describe('record types and navigation (§6.1)', () => {
  it('lists the record types core-api takes, each with its page', () => {
    expect(CUSTOM_RECORDS.map((r) => r.name)).toEqual([
      'projects',
      'quick_jobs',
      'crm_leads',
      'support_tickets',
      'network_parties',
      'materials_orders',
      // FG-11: enquiries and their offerings, as core-api's src/custom-records.ts lists them.
      'enquiries',
      'enquiry_offerings',
    ]);
    expect(recordTypeOf('projects')?.href('prj_1')).toBe('/projects/prj_1');
    expect(CUSTOM_RECORDS.map((r) => r.href('x_1'))).toEqual([
      '/projects/x_1',
      '/custom-fields/quick_jobs/x_1',
      '/crm/x_1',
      '/support/x_1',
      '/queues/network/x_1',
      '/queues/materials-orders/x_1',
      '/queues/enquiries/x_1',
      '/custom-fields/enquiry_offerings/x_1',
    ]);
    expect(recordTypeOf('enquiries')).toMatchObject({
      staffRead: 'crm:read',
      staffWrite: 'crm:manage',
    });
    expect(recordTypeOf('enquiry_offerings')).toMatchObject({ customer: false, vendor: true });
    expect(recordTypeOf('invoices')).toBeUndefined();
    expect(MODULES.find((m) => m.key === 'custom-fields')).toMatchObject({
      href: '/custom-fields',
      section: 'Work',
    });
    for (const code of ['field_record', 'field_name', 'field_options', 'field_audience']) {
      expect(errorText(code)).not.toBe('That did not work; try again.');
    }
  });
});

describe('order, pins and history (TP-20)', () => {
  it('reads a field’s position, empty as the default, and refuses one out of range', () => {
    expect(readPosition('')).toBe(500);
    expect(readPosition('0')).toBe(0);
    expect(readPosition('999')).toBe(999);
    expect(readPosition('1000')).toBeNull();
    expect(readPosition('-1')).toBeNull();
    expect(readPosition('2.5')).toBeNull();
    expect(readPosition('ten')).toBeNull();
    expect(errorText('field_position')).not.toBe('That did not work; try again.');
    expect(errorText('CUSTOM_FIELD_LOCKED')).not.toBe('That did not work; try again.');
  });

  it('starts a new revision from the position in force', () => {
    expect(formStartOf({ label: 'Plot', position: 20 }).position).toBe('20');
    expect(formStartOf({ label: 'Plot' }).position).toBe('');
  });

  it('says what a change did, never a personal value', () => {
    const change = (over: Partial<FieldChange>): FieldChange => ({
      field: 'plot_area',
      label: 'Plot area',
      itemId: 'cfi_1',
      revision: 1,
      at: '2026-10-31T06:30:00.000Z',
      by: 'customer',
      byId: null,
      change: 'set',
      value: 800,
      redacted: false,
      ...over,
    });
    expect(changeText(def(), change({}))).toBe('Set to 800');
    expect(changeText(def(), change({ change: 'cleared', value: null }))).toBe('Cleared');
    expect(changeText(def(), change({ value: null, redacted: true }))).toBe(
      'Changed (personal data: not kept)',
    );
    expect(changeText(undefined, change({}))).toBe('Set');
  });
});
