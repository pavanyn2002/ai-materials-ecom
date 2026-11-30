// The configuration console's words (adaptability.md §6.4, §8, §10.3; config-console-screens.md):
// a provider test's outcome, a document template's form read into the register's body and its
// key, and a configuration version's changes. core-api checks everything again; this only reads
// and says it. Pure: unit-tested.

// ── Providers (§8) ──

/** Why a test connection failed, as core-api says it (TEST_FAILURES): never a secret. */
const TEST_WORDS: Record<string, string> = {
  adapter_unknown: 'This release has no such adapter.',
  not_for_production: 'A stand-in adapter cannot be used in production.',
  config_invalid: 'Its settings do not fit the adapter.',
  secret_name_invalid: 'Its secret name is not under this instance’s name.',
  secret_missing: 'Its secret has not been put yet.',
  secret_unreadable: 'Its secret could not be read.',
  unreachable: 'The provider could not be reached.',
  credentials_refused: 'The provider refused the credentials.',
  timeout: 'The provider did not answer in 15 seconds.',
  unexpected_answer: 'The provider answered in a way we did not expect.',
  failed: 'The test failed.',
};

/** A test's outcome in words: passed, or why not. */
export const testText = (reason: string | null | undefined): string =>
  !reason || reason === 'ok'
    ? 'Connected: the test passed.'
    : (TEST_WORDS[reason] ?? TEST_WORDS.failed!);

/** A test reason fit for a URL: one core-api names, else `failed`. */
export const testReason = (reason: string | null | undefined): string =>
  !reason ? 'ok' : Object.hasOwn(TEST_WORDS, reason) ? reason : 'failed';

/** The register's kind for provider instances (adaptability.md §8.1). */
export const PROVIDER_KIND = 'provider_instance';

// ── Document templates (§6.4) ──

/** The register's kind for document templates. */
export const DOCUMENT_TEMPLATE_KIND = 'document_template';
export const DOCUMENT_KIND = /^[a-z][a-z0-9_.]{1,39}$/;
const SCOPE = /^(default|state:\d{2})$/;
const LANGUAGE = /^[a-z]{2,3}$/;
/** The longest template the register takes (MAX_TEMPLATE_CHARS). */
export const MAX_TEMPLATE_CHARS = 200_000;
const MAX_NOTE = 500;

export interface TemplateDraft {
  kind: string;
  key: string;
  body: {
    documentKind: string;
    scope: string;
    language: string;
    variableSet: number;
    html: string;
  };
  note?: string;
}

/** A template's key, as the register makes it: `<kind>:<scope>:<lang>`. */
export const templateKey = (documentKind: string, scope: string, language: string) =>
  `${documentKind}:${scope}:${language}`;

/** A state's code typed as `29` or `state:29` as the scope; empty for every state. */
export function scopeOf(typed: string): string | null {
  const t = typed.trim();
  if (t === '' || t === 'default') return 'default';
  const scope = /^\d{2}$/.test(t) ? `state:${t}` : t;
  return SCOPE.test(scope) ? scope : null;
}

/** The editor's form as the register's new revision; a code naming what is wrong otherwise. */
export function templateDraftFrom(
  fields: {
    documentKind: string;
    scope: string;
    language: string;
    variableSet: string | number;
    html: string;
    note?: string;
  },
  languages: readonly string[],
): { ok: true; draft: TemplateDraft } | { ok: false; error: string } {
  const scope = scopeOf(fields.scope);
  const variableSet = Number(fields.variableSet);
  const note = (fields.note ?? '').trim();
  if (!DOCUMENT_KIND.test(fields.documentKind)) return { ok: false, error: 'form' };
  if (!scope) return { ok: false, error: 'template_scope' };
  if (!LANGUAGE.test(fields.language) || !languages.includes(fields.language)) {
    return { ok: false, error: 'template_language' };
  }
  if (!Number.isInteger(variableSet) || variableSet < 1 || variableSet > 1000) {
    return { ok: false, error: 'form' };
  }
  if (fields.html.trim() === '' || fields.html.length > MAX_TEMPLATE_CHARS) {
    return { ok: false, error: 'template_html' };
  }
  if (note.length > MAX_NOTE) return { ok: false, error: 'item_note' };
  return {
    ok: true,
    draft: {
      kind: DOCUMENT_TEMPLATE_KIND,
      key: templateKey(fields.documentKind, scope, fields.language),
      body: {
        documentKind: fields.documentKind,
        scope,
        language: fields.language,
        variableSet,
        html: fields.html,
      },
      ...(note ? { note } : {}),
    },
  };
}

// ── Versions (§10.3) ──

/** A value as a short line of text; long ones cut, with how much was left out. */
export function valueText(value: unknown, max = 160): string {
  if (value === undefined) return '—';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === undefined) return '—';
  return text.length > max ? `${text.slice(0, max)}… (${text.length - max} more characters)` : text;
}

/** A definition's change in a version, in words. */
export function itemChangeText(item: {
  action: 'activated' | 'retired';
  revision: number;
  before: { revision: number } | null;
}): string {
  if (item.action === 'retired') return `Retired revision ${item.revision}`;
  return item.before
    ? `Revision ${item.revision} replaced revision ${item.before.revision}`
    : `Revision ${item.revision} came into force (new)`;
}
