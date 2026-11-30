import { describe, expect, it } from 'vitest';
import {
  checkVariablesSchema,
  compileTemplate,
  renderExpressions,
  settingKeysIn,
  settingsVariable,
  templateLogic,
  toPositional,
  validateVariables,
} from '../src/index';

describe('compileTemplate', () => {
  it('renders variables, nested paths, conditionals and lists', () => {
    const render = compileTemplate(
      'Hi {{name}}, {{#if order.express}}express {{/if}}order {{order.id}}:{{#each order.items}} {{this}}{{/each}}',
      { escape: 'none' },
    );
    expect(
      render({ name: 'Priya', order: { id: 'o1', express: true, items: ['tile', 'grout'] } }),
    ).toBe('Hi Priya, express order o1: tile grout');
  });

  it('formats money in rupees and dates in India time', () => {
    const render = compileTemplate('{{money amount}} on {{date at}}', { escape: 'none' });
    expect(
      render({
        amount: { amountPaise: '4000000', currency: 'INR' },
        at: '2026-10-13T20:00:00.000Z',
      }),
    ).toBe('₹40,000.00 on 14 Oct 2026');
  });

  it('escapes HTML for email but not for SMS', () => {
    const variables = { name: '<b>Ravi & Co</b>' };
    expect(compileTemplate('{{name}}', { escape: 'html' })(variables)).toBe(
      '&lt;b&gt;Ravi &amp; Co&lt;/b&gt;',
    );
    expect(compileTemplate('{{name}}', { escape: 'none' })(variables)).toBe('<b>Ravi & Co</b>');
  });

  it('fails on a missing variable instead of sending a blank', () => {
    const render = compileTemplate('Code {{code}}', { escape: 'none' });
    expect(() => render({})).toThrow(/code/);
  });

  it('rejects unknown helpers, partials and syntax errors at compile time', () => {
    expect(() => compileTemplate('{{lookup a b}}', { escape: 'none' })).toThrow(/not valid/);
    expect(() => compileTemplate('{{> header}}', { escape: 'none' })({})).toThrow();
    expect(() => compileTemplate('{{#if}}', { escape: 'none' })).toThrow(/not valid/);
  });

  it('does not expose prototype properties', () => {
    const render = compileTemplate('{{name.constructor}}', { escape: 'none' });
    expect(() => render({ name: 'x' })).toThrow();
  });

  it('formats appointments with the time in India', () => {
    const render = compileTemplate('{{datetime at}}', { escape: 'none' });
    expect(render({ at: '2026-10-15T04:30:00.000Z' })).toBe('15 Oct 2026, 10:00 am');
  });

  it('rejects money and date helpers given the wrong input', () => {
    expect(() => compileTemplate('{{money x}}', { escape: 'none' })({ x: 12.5 })).toThrow(/money/);
    expect(() => compileTemplate('{{date x}}', { escape: 'none' })({ x: 'yesterday' })).toThrow(
      /date/,
    );
    expect(() => compileTemplate('{{datetime x}}', { escape: 'none' })({ x: 7 })).toThrow(
      /datetime/,
    );
  });
});

describe('settings in templates (configuration.md §10 S3)', () => {
  const source =
    'Resolved within {{settings.support.deadlines.grievance.resolve_days}} days{{#if late}}, or {{settings.support.tickets.reopen_days}}{{/if}}; again {{settings.support.deadlines.grievance.resolve_days}}.';

  it('lists the keys a template names, once each, inside blocks too', () => {
    expect(settingKeysIn(source)).toEqual([
      'support.deadlines.grievance.resolve_days',
      'support.tickets.reopen_days',
    ]);
    expect(settingKeysIn('Hi {{name}}, {{money total}}')).toEqual([]);
    expect(() => settingKeysIn('{{settings}}')).toThrow(/Name the setting/);
  });

  it('renders the values it is given, nested by the key', () => {
    const settings = settingsVariable({
      'support.deadlines.grievance.resolve_days': 30,
      'support.tickets.reopen_days': 7,
    });
    expect(compileTemplate(source, { escape: 'none' })({ late: true, settings })).toBe(
      'Resolved within 30 days, or 7; again 30.',
    );
  });

  it('fails loudly on a key it was not given, never a blank', () => {
    const settings = settingsVariable({ 'support.tickets.reopen_days': 7 });
    expect(() => compileTemplate(source, { escape: 'none' })({ late: false, settings })).toThrow(
      /grievance|deadlines/,
    );
  });

  it('refuses a key that is also a group', () => {
    expect(() => settingsVariable({ 'a.b': 1, 'a.b.c': 2 })).toThrow(/a setting and a group/);
    expect(() => settingsVariable({ 'a.b.c': 2, 'a.b': 1 })).toThrow(/a setting and a group/);
  });
});

describe('variables schema', () => {
  const schema = {
    type: 'object',
    required: ['code'],
    properties: { code: { type: 'string', pattern: '^\\d{6}$' }, name: { type: 'string' } },
    additionalProperties: false,
  };

  it('accepts a valid JSON Schema and rejects nonsense', () => {
    expect(checkVariablesSchema(schema)).toEqual({ ok: true });
    const bad = checkVariablesSchema({ type: 'not-a-type' });
    expect(bad.ok).toBe(false);
  });

  it('validates variables and explains failures', () => {
    expect(validateVariables(schema, { code: '123456' })).toEqual({ ok: true });
    const result = validateVariables(schema, { code: 'abc', extra: 1 });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors.join(' ')).toMatch(/code|pattern|additional/);
  });
});

describe('provider templates', () => {
  const source = 'Hi {{name}}, {{money amount}} is held for {{ order.label }}.';
  const variables = {
    name: 'Priya',
    amount: { amountPaise: '4000000', currency: 'INR' },
    order: { label: 'Milestone 2' },
  };

  it('number each expression for WhatsApp and DLT, and render them one by one', () => {
    const whatsapp = toPositional(source, 'whatsapp');
    expect(whatsapp).toEqual({
      body: 'Hi {{1}}, {{2}} is held for {{3}}.',
      expressions: ['name', 'money amount', 'order.label'],
    });
    expect(toPositional(source, 'dlt').body).toBe('Hi {#var#}, {#var#} is held for {#var#}.');
    expect(renderExpressions(whatsapp.expressions, variables)).toEqual([
      'Priya',
      '₹40,000.00',
      'Milestone 2',
    ]);
    expect(toPositional('No variables at all.', 'whatsapp')).toEqual({
      body: 'No variables at all.',
      expressions: [],
    });
  });

  it('refuse logic, raw output and invalid templates', () => {
    for (const bad of [
      '{{#if a}}x{{/if}}',
      '{{{raw}}}',
      '{{> header}}',
      '{{! note}}',
      '{{lookup a b}}',
      // Whitespace control does not open a way round the rule.
      '{{~#if a}}x{{~else~}}y{{~/if}}',
      '{{~{raw}~}}',
      '{{~&raw}}',
      '{{~> header}}',
    ]) {
      expect(() => toPositional(bad, 'whatsapp'), bad).toThrow(/logic|not valid/);
    }
    expect(toPositional('Hi {{~ name ~}} there', 'whatsapp').expressions).toEqual(['~ name ~']);
  });
});

describe('a template’s logic (translation packs)', () => {
  it('is the same when only the words and the order of values change', () => {
    expect(templateLogic('Hi {{name}}, order {{money total}}.')).toEqual(
      templateLogic('{{money total}} ஆர்டர், {{name}} வணக்கம்.'),
    );
    expect(templateLogic('{{#if joinUrl}}Join: {{joinUrl}}{{else}}Soon{{/if}}')).toEqual([
      '{{#if joinUrl}} {{joinUrl}} {{else}} {{/if}}',
    ]);
    // Whitespace control changes no logic.
    expect(templateLogic('{{~ name ~}}')).toEqual(templateLogic('{{name}}'));
  });

  it('tells raw output, blocks, partials and comments from an escaped value', () => {
    const english = templateLogic('{{name}}');
    for (const translated of [
      '{{{name}}}',
      '{{& name}}',
      '{{#if name}}{{name}}{{/if}}',
      '{{name}}{{> footer}}',
      '{{name}}{{! note }}',
      '{{name}}{{!-- note --}}',
    ]) {
      expect(templateLogic(translated), translated).not.toEqual(english);
    }
    expect(templateLogic('{{{name}}}')).toEqual(['{{{name}}}']);
    expect(templateLogic('{{&name}}')).toEqual(['{{{name}}}']);
    expect(() => templateLogic('{{#if}}')).toThrow(/not valid/);
  });
});
