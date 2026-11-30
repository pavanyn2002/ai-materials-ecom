// Platform templates as Ops edit them (templates.md §2, §3): content and variables typed as
// JSON, checked to parse before anything is sent, and core-api's refusals put in plain words.
// Pure: unit-tested.

/** The types core-api stores (its TEMPLATE_TYPES); the list filter offers these. */
export const TEMPLATE_TYPES = [
  'message',
  'quote',
  'plan',
  'contract',
  'checklist',
  'macro',
  'catalogue_upload',
  'view',
  'boq',
  'board',
] as const;

export const TEMPLATE_ID = /^tpl_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A draft core-api stores as JSON; well over any real template. */
export const MAX_JSON_CHARS = 200_000;

export type JsonObject = Record<string, unknown>;
export type ParsedJson = { ok: true; value: JsonObject } | { ok: false; problem: string };

/** Text typed as a JSON object; the problem in words when it is not one. */
export function parseJsonObject(text: string, what: string): ParsedJson {
  if (text.trim() === '') return { ok: false, problem: `${what} is empty; write a JSON object.` };
  if (text.length > MAX_JSON_CHARS) {
    return { ok: false, problem: `${what} is longer than ${MAX_JSON_CHARS} characters.` };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, problem: `${what} is not valid JSON: ${(error as Error).message}` };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, problem: `${what} must be a JSON object, in { }.` };
  }
  return { ok: true, value: value as JsonObject };
}

/** JSON as staff read it in the editor. */
export const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** What core-api's refusal codes mean on this page. */
const REFUSALS: Record<string, string> = {
  VALIDATION_FAILED: 'The content does not match this template type.',
  VARIABLES_SCHEMA_INVALID: 'The variables schema is not valid JSON Schema.',
  VARIABLES_INVALID: 'The preview variables do not fill this template.',
  NOT_PUBLISHED: 'This template has no published version yet; preview the draft instead.',
  NOTHING_TO_PUBLISH: 'The latest version is already published.',
  WORK_ITEM_INACTIVE: 'A quote line names a work item that is archived or unknown.',
  TEMPLATE_OUTDATED: 'This version no longer matches its type or the catalogue.',
  VIEW_OUTDATED: 'The view names a filter its list no longer has.',
  CATEGORY_NOT_LEAF: 'An upload template is for a leaf category only.',
  RENDERER_NOT_AVAILABLE: 'Templates of this type cannot be previewed yet.',
  NOT_FOUND: 'That template or version is no longer there. Refresh the page.',
  FORBIDDEN: 'Your role cannot do this. Ask an admin for template access.',
};

const MAX_PROBLEMS = 20;

/**
 * A failed save or render in words: what was refused, then each problem core-api named (content
 * issues with their path, schema or variable errors), at most 20.
 */
export function refusal(error: unknown): { message: string; problems: string[] } {
  const body = (error as { error?: { code?: unknown; message?: unknown; details?: unknown } })
    ?.error;
  const code = typeof body?.code === 'string' ? body.code : '';
  const message =
    REFUSALS[code] ?? (typeof body?.message === 'string' ? body.message : 'That did not work.');
  const details = (body?.details ?? {}) as { issues?: unknown; errors?: unknown };
  const issues = Array.isArray(details.issues)
    ? details.issues.map((issue: { path?: unknown; message?: unknown }) =>
        [issue?.path ? `${String(issue.path)}:` : '', String(issue?.message ?? '')]
          .join(' ')
          .trim(),
      )
    : [];
  const errors = Array.isArray(details.errors) ? details.errors.map(String) : [];
  const named = [...issues, ...errors].filter(Boolean);
  // A refusal with no details often says what it is in its own message.
  const problems =
    named.length === 0 && REFUSALS[code] && typeof body?.message === 'string'
      ? [body.message]
      : named;
  return { message, problems: problems.slice(0, MAX_PROBLEMS) };
}
