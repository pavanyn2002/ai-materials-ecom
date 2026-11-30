// @platform/templating: restricted Handlebars for message and document templates
// (docs/design/communications.md §3). Strict variables, three helpers, no partials, no prototype
// access; JSON Schema validation of variables with Ajv (./schema.ts).
import { AppError, formatInr, Money, MoneyWire } from '@platform/kernel';
import Handlebars from 'handlebars';

export interface CompileOptions {
  /** `html` for email bodies; `none` for SMS, WhatsApp and push. */
  escape: 'html' | 'none';
}

export type Renderer = (variables: Record<string, unknown>) => string;

// Built-ins other than if, unless and each are switched off; with knownHelpersOnly, anything
// else fails to compile.
const KNOWN_HELPERS = {
  money: true,
  date: true,
  datetime: true,
  lookup: false,
  log: false,
  with: false,
} as const;

const env = Handlebars.create();

env.registerHelper('money', (value: unknown) => {
  const wire = MoneyWire.safeParse(value);
  if (!wire.success) throw new Error('money helper needs { amountPaise, currency: "INR" }');
  return formatInr(Money.fromWire(wire.data));
});

const DATE = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

env.registerHelper('date', (value: unknown) => {
  const date = typeof value === 'string' ? new Date(value) : undefined;
  if (!date || Number.isNaN(date.getTime()))
    throw new Error('date helper needs an ISO date string');
  return DATE.format(date);
});

const DATE_TIME = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

/** Appointments: the date and the time in India, e.g. "15 Oct 2026, 10:00 am". */
env.registerHelper('datetime', (value: unknown) => {
  const date = typeof value === 'string' ? new Date(value) : undefined;
  if (!date || Number.isNaN(date.getTime()))
    throw new Error('datetime helper needs an ISO date string');
  return DATE_TIME.format(date);
});

const invalid = (message: string) => new AppError('TEMPLATE_INVALID', 400, message);

/** Compiles once; the renderer throws when a variable is missing or a helper is misused. */
export function compileTemplate(source: string, options: CompileOptions): Renderer {
  let template: HandlebarsTemplateDelegate;
  try {
    template = env.compile(source, {
      strict: true,
      knownHelpers: KNOWN_HELPERS,
      knownHelpersOnly: true,
      noEscape: options.escape === 'none',
    });
    // Compile eagerly so syntax errors surface here, not at first render.
    env.precompile(source, { strict: true, knownHelpers: KNOWN_HELPERS, knownHelpersOnly: true });
  } catch (error) {
    throw invalid(`Template is not valid: ${(error as Error).message.split('\n')[0]}`);
  }
  return (variables) =>
    template(variables, {
      allowProtoPropertiesByDefault: false,
      allowProtoMethodsByDefault: false,
    });
}

export {
  cachedValidatorCount,
  checkVariablesSchema,
  MAX_CACHED_VALIDATORS,
  MAX_SCHEMA_CHARS,
  MAX_SCHEMA_DEPTH,
  validateVariables,
  VETTED_FORMATS,
  VETTED_PATTERNS,
  type Check,
  type SchemaOptions,
  type SchemaTrust,
} from './schema';

/**
 * Text and escaped `{{expressions}}` only: no blocks, partials, comments, raw output or `else`.
 * Checked on Handlebars' own syntax tree, so spellings such as `{{~#if}}` or `{{~{raw}}}` are
 * caught as surely as `{{#if}}` (messaging.md M2, templates.md T6).
 */
export function assertExpressionsOnly(source: string, message = 'Use {{expressions}} only.'): void {
  let program: hbs.AST.Program;
  try {
    program = env.parse(source);
  } catch (error) {
    throw invalid(`Template is not valid: ${(error as Error).message.split('\n')[0]}`);
  }
  for (const node of program.body) {
    if (node.type === 'ContentStatement') continue;
    if (node.type === 'MustacheStatement' && (node as hbs.AST.MustacheStatement).escaped) continue;
    throw invalid(message);
  }
}

/** An expression as written, whitespace aside: a path, a literal or a `(sub expression)`. */
function expressionText(node: hbs.AST.Expression): string {
  switch (node.type) {
    case 'PathExpression':
      return (node as hbs.AST.PathExpression).original;
    case 'SubExpression': {
      const sub = node as hbs.AST.SubExpression;
      return `(${callText(sub.path, sub.params, sub.hash)})`;
    }
    case 'StringLiteral':
      return JSON.stringify((node as hbs.AST.StringLiteral).value);
    case 'NumberLiteral':
    case 'BooleanLiteral':
      return String((node as hbs.AST.NumberLiteral | hbs.AST.BooleanLiteral).value);
    case 'UndefinedLiteral':
      return 'undefined';
    case 'NullLiteral':
      return 'null';
    default:
      return node.type;
  }
}

function callText(
  path: hbs.AST.Expression,
  params: readonly hbs.AST.Expression[],
  hash: hbs.AST.Hash | undefined,
): string {
  return [
    expressionText(path),
    ...params.map(expressionText),
    ...(hash?.pairs ?? []).map((pair) => `${pair.key}=${expressionText(pair.value)}`),
  ].join(' ');
}

function logicIn(program: hbs.AST.Program | undefined): string[] {
  const out: string[] = [];
  for (const node of program?.body ?? []) {
    switch (node.type) {
      case 'ContentStatement':
        break;
      case 'MustacheStatement': {
        const m = node as hbs.AST.MustacheStatement;
        const call = callText(m.path, m.params, m.hash);
        out.push(m.escaped ? `{{${call}}}` : `{{{${call}}}}`);
        break;
      }
      case 'BlockStatement': {
        const b = node as hbs.AST.BlockStatement;
        out.push(
          [
            `{{#${callText(b.path, b.params, b.hash)}}}`,
            ...logicIn(b.program),
            ...(b.inverse ? ['{{else}}', ...logicIn(b.inverse)] : []),
            `{{/${expressionText(b.path)}}}`,
          ].join(' '),
        );
        break;
      }
      case 'PartialStatement':
      case 'PartialBlockStatement': {
        const partial = node as hbs.AST.PartialStatement;
        out.push(`{{> ${expressionText(partial.name)}}}`);
        break;
      }
      case 'CommentStatement':
        out.push('{{! comment}}');
        break;
      default:
        out.push(`{{${node.type}}}`);
    }
  }
  return out.sort();
}

/**
 * A template's logic without its text, from Handlebars' own syntax tree: each expression
 * (`{{x}}`, or `{{{x}}}` when it is raw, `{{&x}}` included), block with what it holds, partial
 * and comment, sorted at each level, so a translation that moves words and values about has the
 * same logic as its English and one that adds raw output, a block, a partial or a comment does
 * not. Throws TEMPLATE_INVALID on a template that does not parse.
 */
export function templateLogic(source: string): string[] {
  let program: hbs.AST.Program;
  try {
    program = env.parse(source);
  } catch (error) {
    throw invalid(`Template is not valid: ${(error as Error).message.split('\n')[0]}`);
  }
  return logicIn(program);
}

/**
 * The variable `{{settings.<key>}}` reads (configuration.md §10 S3): a published number such as a
 * deadline is the setting's value at the message's or document's date, never a copy in the text.
 */
export const SETTINGS_VARIABLE = 'settings';

/** Every `settings.<key>` a template names, each once, in order of first use. */
export function settingKeysIn(source: string): string[] {
  let program: hbs.AST.Program;
  try {
    program = env.parse(source);
  } catch (error) {
    throw invalid(`Template is not valid: ${(error as Error).message.split('\n')[0]}`);
  }
  const keys = new Set<string>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const path = node as Partial<hbs.AST.PathExpression>;
    if (path.type === 'PathExpression') {
      if (path.data || path.parts?.[0] !== SETTINGS_VARIABLE) return;
      if (path.parts.length < 2) throw invalid('Name the setting: {{settings.<key>}}.');
      keys.add(path.parts.slice(1).join('.'));
      return;
    }
    for (const [name, value] of Object.entries(node)) if (name !== 'loc') visit(value);
  };
  visit(program);
  return [...keys];
}

/** The `settings` variable from values by key: `{ 'a.b': 1 }` becomes `{ a: { b: 1 } }`. */
export function settingsVariable(values: Record<string, unknown>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const parts = key.split('.');
    let node = root;
    parts.slice(0, -1).forEach((part, i) => {
      const next = node[part];
      if (next !== undefined && (next === null || typeof next !== 'object')) {
        throw new Error(`${parts.slice(0, i + 1).join('.')} is a setting and a group`);
      }
      node = (next ?? (node[part] = {})) as Record<string, unknown>;
    });
    const last = parts[parts.length - 1]!;
    if (node[last] !== undefined) throw new Error(`${key} is a setting and a group`);
    node[last] = value;
  }
  return root;
}

/** How a provider numbers placeholders: WhatsApp `{{1}}`, Indian SMS DLT `{#var#}`. */
export type PlaceholderStyle = 'whatsapp' | 'dlt';

export interface Positional {
  /** The text to register at the provider, with numbered placeholders. */
  body: string;
  /** The Handlebars expression behind each placeholder, in order. */
  expressions: string[];
}

const MUSTACHE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * A template in the provider's form (docs/design/messaging.md M2): each `{{expression}}` becomes
 * a numbered placeholder. Providers have no logic, so blocks, comments, partials and raw output
 * are refused.
 */
export function toPositional(source: string, style: PlaceholderStyle): Positional {
  assertExpressionsOnly(
    source,
    'Provider templates cannot hold logic; write this channel without #if or #each.',
  );
  compileTemplate(source, { escape: 'none' });
  const expressions: string[] = [];
  const body = source.replace(MUSTACHE, (_match, expression: string) => {
    expressions.push(expression.trim());
    return style === 'whatsapp' ? `{{${expressions.length}}}` : '{#var#}';
  });
  return { body, expressions };
}

/** Each placeholder's value: its expression rendered on its own (M2). */
export function renderExpressions(
  expressions: readonly string[],
  variables: Record<string, unknown>,
): string[] {
  return expressions.map((expression) =>
    compileTemplate(`{{${expression}}}`, { escape: 'none' })(variables),
  );
}
