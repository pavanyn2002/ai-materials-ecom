import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { findPersonalData, outputJsonSchema, redactText, verhoeffValid } from '../src';

describe('redactText', () => {
  it.each([
    ['Call me on 9845012345', 'Call me on [phone]'],
    ['Call +91 98450 12345 or 091-98450-12345', 'Call [phone] or 091-[phone]'],
    ['WhatsApp 919845012345 please', 'WhatsApp [phone] please'],
    ['Ring 987-654-3210 or +91 987 654 3210', 'Ring [phone] or [phone]'],
    ['Or +91.98765.43210, 0091 98450 12345, 98 4501 2345', 'Or [phone], [phone], [phone]'],
    ['Office 080-41234567, home 022 2345 6789', 'Office [phone], home [phone]'],
    ['Desk (080) 41234567 or 02223456789', 'Desk [phone] or [phone]'],
    ['Branch +91 80 4123 4567', 'Branch [phone]'],
    ['Mail asha.rao+site@mail.example.co.in today', 'Mail [email] today'],
    ['PAN ABCPR1234K on file', 'PAN [pan] on file'],
    ['GSTIN 29ABCPR1234K1Z5 registered', 'GSTIN [gstin] registered'],
    ['Aadhaar 2345 6789 0124 seen', 'Aadhaar [id-number] seen'],
    ['Aadhaar 498712345679', 'Aadhaar [id-number]'],
    ['Assigned to usr_01M4T0000000000000000000AB', 'Assigned to [ref]'],
  ])('replaces %s', (input, expected) => {
    expect(redactText(input)).toBe(expected);
    expect(findPersonalData(redactText(input))).toEqual([]);
  });

  it.each([
    'Tile 120 sq ft at ₹85 per sq ft by 2026-11-02, site 560034, 600x600 mm, 12 boxes',
    'Budget Rs 65000-85000, or ₹65000 85000 with fitting; INR 98450 12345 total',
    'Sizes 1200 2400 3000 mm, wall 2400 x 3000',
    'Seasons 2024 2025 2026',
  ])('keeps measurements, prices, dates and pincodes: %s', (text) => {
    expect(redactText(text)).toBe(text);
    expect(findPersonalData(text)).toEqual([]);
  });

  it('prefers privacy where two five-digit figures read like a mobile', () => {
    expect(redactText('Quotes 75000 85000 95000')).toBe('Quotes [phone] 95000');
  });

  it('replaces listed names whole, in any spacing and case, and their words of 3+ letters', () => {
    expect(
      redactText('Asha Rao said ASHA would pay; Ashanti is a colour', ['Asha', 'Asha Rao']),
    ).toBe('[name] said [name] would pay; Ashanti is a colour');
    expect(redactText('Mrs. Rao and Asha  Rao met', ['Asha Rao'])).toBe(
      'Mrs. [name] and [name] met',
    );
    expect(redactText('Mr. R.K. (Bob) agreed', ['R.K. (Bob)', ' ', 'x'])).toBe('Mr. [name] agreed');
    // Two-letter words alone would blank too much: kept unless the whole name appears.
    expect(redactText('Om Rao and Om', ['Om Rao'])).toBe('[name] and Om');
  });

  it('finds what is left', () => {
    expect(findPersonalData('a@b.co 9845012345 2345-6789-0124')).toEqual([
      'a@b.co',
      '9845012345',
      '2345-6789-0124',
    ]);
  });

  it('checks Aadhaar-shaped numbers with Verhoeff', () => {
    expect(verhoeffValid('234567890124')).toBe(true);
    expect(verhoeffValid('234567890123')).toBe(false);
    expect(redactText('Ref 2345 6789 0123')).toBe('Ref 2345 6789 0123');
  });
});

describe('outputJsonSchema', () => {
  it('closes every object and drops constraints structured outputs reject', () => {
    const schema = outputJsonSchema(
      z.object({
        title: z.string().min(1).max(80),
        lines: z
          .array(
            z.object({
              item: z.string().regex(/^[a-z]+$/),
              quantity: z.number().min(0).max(1000),
              at: z.iso.datetime(),
              note: z.string().optional(),
            }),
          )
          .min(2)
          .max(5),
        kind: z.enum(['a', 'b']),
      }),
    );
    expect(JSON.stringify(schema)).not.toMatch(
      /minLength|maxLength|pattern|minimum|maximum|maxItems|\$schema/,
    );
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['title', 'lines', 'kind'],
      properties: {
        lines: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['item', 'quantity', 'at'],
            properties: { at: { type: 'string', format: 'date-time' } },
          },
        },
        kind: { enum: ['a', 'b'] },
      },
    });
  });

  it('keeps fields named like schema keywords', () => {
    const schema = outputJsonSchema(
      z.object({
        pattern: z.string().max(10),
        format: z.string(),
        minimum: z.number().min(0),
        maximum: z.number(),
        default: z.boolean(),
      }),
    );
    expect(Object.keys(schema['properties'] as object)).toEqual([
      'pattern',
      'format',
      'minimum',
      'maximum',
      'default',
    ]);
    expect(schema['required']).toEqual(['pattern', 'format', 'minimum', 'maximum', 'default']);
    expect(schema).toMatchObject({ properties: { pattern: { type: 'string' } } });
    expect(
      JSON.stringify((schema['properties'] as Record<string, unknown>)['pattern']),
    ).not.toMatch(/maxLength/);
  });

  it('refuses records, which a closed schema could only hold empty', () => {
    expect(() => outputJsonSchema(z.object({ extra: z.record(z.string(), z.string()) }))).toThrow(
      /records/,
    );
  });

  it('drops formats it does not support', () => {
    const schema = outputJsonSchema(z.object({ id: z.string().regex(/x/), when: z.iso.date() }));
    expect(schema).toMatchObject({ properties: { when: { format: 'date' } } });
  });
});
