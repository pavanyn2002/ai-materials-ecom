// Document kinds and their templates (docs/design/adaptability.md §6.4, D-ADAPT-12, CD-14): each
// kind is declared in code with its versioned variable set, its code-rendered partials (the
// locked statutory blocks among them), the escaping of its frame and today's frame as its shipped
// template. A template is checked against its kind (the language, the HTML, the CSS, the locked
// blocks at its top level) and rendered over sample variables, whose visible text must hold every
// locked block's (`TEMPLATE_STATUTORY_MISSING`). Rendering checks the same text again on the real
// document. Pure.
import { AppError } from '@platform/kernel';
import { htmlProblems, sanitiseHtmlStyles, visibleText } from './html';
import { parseDocumentTemplate, renderNodes, type ParsedTemplate, type Scope } from './language';

export interface DocumentKind {
  /** `invoice.platform`, `toolkit.quote`, … */
  kind: string;
  /** The console's name for it. */
  label: string;
  /**
   * Statutory documents (invoices, credit notes): their locked blocks are checked and their
   * templates need a second person (D-ADAPT-3).
   */
  statutory: boolean;
  /** The variable set's version; a template names the version it was written for. */
  version: number;
  variables: Scope;
  /** How the kind's frame escapes values (the shipped template reproduces today's HTML). */
  escape(value: string): string;
  /** Today's frame as a template: what applies when no template is in force. */
  shipped: string;
  /** Variables the activation check renders a template over: every optional block both ways. */
  samples: readonly Readonly<Record<string, unknown>>[];
}

export const TEMPLATE_STATUTORY_MISSING = 'TEMPLATE_STATUTORY_MISSING';

/** Today's `esc` in Payments' invoices, the toolkit and statements: numeric references. */
export const escapeNumeric = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The contract's and the inspection report's: named references. */
export const escapeNamed = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const lockedPartials = (kind: DocumentKind): string[] =>
  Object.entries(kind.variables.partials ?? {})
    .filter(([, p]) => p.locked)
    .map(([name]) => name);

/** The locked blocks whose text the rendered document's visible text lacks. */
export function missingStatutoryText(
  kind: DocumentKind,
  html: string,
  variables: Readonly<Record<string, unknown>>,
): string[] {
  const text = visibleText(html);
  return lockedPartials(kind).filter((name) => {
    const own = visibleText(kind.variables.partials![name]!.render(variables));
    return own !== '' && !text.includes(own);
  });
}

const statutoryProblem = (names: readonly string[], why: string) =>
  `${TEMPLATE_STATUTORY_MISSING}: ${names.map((n) => `{{> ${n}}}`).join(', ')} ${why}`;

/** The template parsed and its HTML checked, or the problems. */
function checked(
  kind: DocumentKind,
  source: string,
): { ok: true; template: ParsedTemplate } | { ok: false; problems: string[] } {
  const parsed = parseDocumentTemplate(source, kind.variables);
  if (!parsed.ok) return parsed;
  const problems = htmlProblems(parsed.template.skeleton);
  const absent = lockedPartials(kind).filter((n) => !parsed.template.topLevelPartials.has(n));
  if (absent.length > 0) {
    problems.push(statutoryProblem(absent, 'must be printed on every document of this kind.'));
  }
  return problems.length > 0 ? { ok: false, problems } : parsed;
}

/**
 * Everything wrong with a template for its kind, in words (the register's `validate`). A problem
 * about a locked block starts with `TEMPLATE_STATUTORY_MISSING:`.
 */
export function templateProblems(kind: DocumentKind, source: string): string[] {
  const parsed = checked(kind, source);
  if (!parsed.ok) return parsed.problems;
  const problems = new Set<string>();
  for (const sample of kind.samples) {
    let html: string;
    try {
      html = sanitiseHtmlStyles(renderNodes(parsed.template.nodes, sample, kind.escape));
    } catch (error) {
      problems.add(`The template does not render: ${(error as Error).message}`);
      continue;
    }
    const missing = missingStatutoryText(kind, html, sample);
    if (missing.length > 0) {
      problems.add(statutoryProblem(missing, 'is not in the printed text of a sample document.'));
    }
  }
  return [...problems];
}

/**
 * A document of the kind: the template given, or the shipped one (null). Refuses
 * (`TEMPLATE_INVALID`, `TEMPLATE_STATUTORY_MISSING`) rather than print a document without a
 * locked block's text; the caller falls back to the shipped template.
 */
export function renderDocument(
  kind: DocumentKind,
  source: string | null,
  variables: Readonly<Record<string, unknown>>,
): string {
  const parsed = checked(kind, source ?? kind.shipped);
  if (!parsed.ok) {
    const statutory = parsed.problems.find((p) => p.startsWith(TEMPLATE_STATUTORY_MISSING));
    throw new AppError(
      statutory ? TEMPLATE_STATUTORY_MISSING : 'TEMPLATE_INVALID',
      422,
      `The ${kind.label} template cannot be used: ${parsed.problems[0]}`,
      { problems: parsed.problems },
    );
  }
  const html = sanitiseHtmlStyles(renderNodes(parsed.template.nodes, variables, kind.escape));
  const missing = missingStatutoryText(kind, html, variables);
  if (missing.length > 0) {
    throw new AppError(
      TEMPLATE_STATUTORY_MISSING,
      422,
      statutoryProblem(missing, 'is not in the printed text.'),
    );
  }
  return html;
}

// ---- Keys and choosing a template ---------------------------------------------------------

/** `default`, or a registration's state: `state:29`. */
export type TemplateScope = 'default' | `state:${string}`;

export const SCOPE_PATTERN = /^(default|state:\d{2})$/;

/** A template's key on the register: `<kind>:<scope>:<lang>` (§6.4). */
export const templateKey = (kind: string, scope: TemplateScope, language: string): string =>
  `${kind}:${scope}:${language}`;

/** A template in force, as the owning service reads it. */
export interface TemplateItem<R = unknown> {
  key: string;
  html: string;
  /** What the document keeps (A3). */
  ref: R;
}

/**
 * The template a document uses: its registration's state before the default scope, its language
 * before English. Null: none is in force, and the shipped template applies.
 */
export function pickTemplate<R>(
  items: readonly TemplateItem<R>[],
  kind: string,
  where: { state?: string | null | undefined; language?: string | undefined },
): TemplateItem<R> | null {
  const language = where.language ?? 'en';
  const scopes: TemplateScope[] = where.state ? [`state:${where.state}`, 'default'] : ['default'];
  const languages = language === 'en' ? ['en'] : [language, 'en'];
  const byKey = new Map(items.map((item) => [item.key, item]));
  for (const scope of scopes) {
    for (const lang of languages) {
      const hit = byKey.get(templateKey(kind, scope, lang));
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * A document of the kind with the template chosen, or the shipped one when there is none or it
 * cannot be used now (a variable a release removed, a statutory block the real values leave
 * empty): `ref` is null then, and `fallback` says why.
 */
export function renderWithFallback<R>(
  kind: DocumentKind,
  template: TemplateItem<R> | null,
  variables: Readonly<Record<string, unknown>>,
): { html: string; ref: R | null; fallback?: AppError } {
  if (template) {
    try {
      return { html: renderDocument(kind, template.html, variables), ref: template.ref };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return { html: renderDocument(kind, null, variables), ref: null, fallback: error };
    }
  }
  return { html: renderDocument(kind, null, variables), ref: null };
}
