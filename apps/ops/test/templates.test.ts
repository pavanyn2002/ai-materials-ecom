// Template drafts as Ops type them: JSON checked before sending, refusals in plain words.
import { describe, expect, it } from 'vitest';
import { MAX_JSON_CHARS, parseJsonObject, pretty, refusal } from '../src/lib/templates';

describe('parseJsonObject', () => {
  it('reads a JSON object', () => {
    expect(parseJsonObject('{"a": 1}', 'Content')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('names what is wrong: empty, not JSON, not an object, too long', () => {
    expect(parseJsonObject('  ', 'Content')).toEqual({
      ok: false,
      problem: 'Content is empty; write a JSON object.',
    });
    const broken = parseJsonObject('{"a": }', 'Content');
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.problem).toMatch(/^Content is not valid JSON: /);
    expect(parseJsonObject('[1]', 'Variables')).toEqual({
      ok: false,
      problem: 'Variables must be a JSON object, in { }.',
    });
    expect(parseJsonObject('null', 'Variables').ok).toBe(false);
    expect(parseJsonObject(`"${'x'.repeat(MAX_JSON_CHARS)}"`, 'Content').ok).toBe(false);
  });

  it('pretty-prints for the editor', () => {
    expect(pretty({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}');
  });
});

describe('refusal', () => {
  it('lists content issues with their paths', () => {
    expect(
      refusal({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'The template content is not valid.',
          details: { issues: [{ path: 'milestones.0.percentBps', message: 'Too small' }] },
        },
      }),
    ).toEqual({
      message: 'The content does not match this template type.',
      problems: ['milestones.0.percentBps: Too small'],
    });
  });

  it('lists schema and variable errors', () => {
    expect(
      refusal({
        error: {
          code: 'VARIABLES_INVALID',
          message: 'x',
          details: { errors: ['contractValuePaise is required'] },
        },
      }).problems,
    ).toEqual(['contractValuePaise is required']);
  });

  it('uses core-api’s own words when a known refusal has no details', () => {
    expect(
      refusal({
        error: {
          code: 'WORK_ITEM_INACTIVE',
          message: 'Work item wki_1 is not an active work item.',
        },
      }),
    ).toEqual({
      message: 'A quote line names a work item that is archived or unknown.',
      problems: ['Work item wki_1 is not an active work item.'],
    });
  });

  it('falls back to the message, then to a generic line', () => {
    expect(refusal({ error: { code: 'SOMETHING_NEW', message: 'New thing.' } })).toEqual({
      message: 'New thing.',
      problems: [],
    });
    expect(refusal(undefined)).toEqual({ message: 'That did not work.', problems: [] });
  });
});
