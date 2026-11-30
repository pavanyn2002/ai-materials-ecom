// The document template language (docs/design/adaptability.md §6.4, D-ADAPT-12, templates.md T6):
// HTML with `{{path}}` (always escaped), `{{#if block}}…{{else}}…{{/if}}` over declared optional
// blocks, `{{#each list}}…{{/each}}` over declared lists and `{{> partial}}` for HTML the code
// renders (the locked statutory blocks among them). Nothing else: no helpers, no raw output, no
// lookups outside the declared variables, no whitespace control. Parsed with Handlebars' own
// parser (so `{{~#if}}` or `{{{raw}}}` are caught on its syntax tree) and rendered here, so the
// output is exactly the text written: no standalone-line stripping, no indentation of partials.
import { AppError } from '@platform/kernel';
import Handlebars from 'handlebars';

/** HTML a document kind's code renders from the variables in scope; never edited by a template. */
export interface CodePartial {
  /**
   * Locked (CD-14): a template of the kind must print it at its top level, outside any block,
   * and its text must be in the rendered document (`TEMPLATE_STATUTORY_MISSING`).
   */
  locked?: boolean | undefined;
  render(context: Readonly<Record<string, unknown>>): string;
}

/** What a template may name at one level: the variables, or one item of a list. */
export interface Scope {
  /** Paths `{{path}}` prints (dotted, `this` for a list of plain values). */
  readonly scalars: readonly string[];
  /** Paths `{{#if}}` tests. */
  readonly blocks?: readonly string[] | undefined;
  /** Arrays `{{#each}}` walks, each item a scope of its own. */
  readonly lists?: Readonly<Record<string, Scope>> | undefined;
  /** HTML `{{> name}}` inserts. */
  readonly partials?: Readonly<Record<string, CodePartial>> | undefined;
}

export type TemplateNode =
  | { type: 'text'; value: string }
  | { type: 'var'; path: string }
  | { type: 'if'; path: string; then: TemplateNode[]; otherwise: TemplateNode[] }
  | { type: 'each'; path: string; body: TemplateNode[] }
  | { type: 'partial'; name: string; partial: CodePartial };

export interface ParsedTemplate {
  nodes: TemplateNode[];
  /**
   * The template's HTML with every value and partial replaced by MARK and every block's opening,
   * `{{else}}` and closing by BLOCK_MARK (each branch of a block in turn), for the HTML check:
   * where a value or a block may stand.
   */
  skeleton: string;
  /** Partials named outside any block. */
  topLevelPartials: ReadonlySet<string>;
}

/** Stands for a `{{value}}` or `{{> partial}}` in the skeleton; refused in a template's text. */
export const MARK = '\u0000';

/**
 * Stands for a block's `{{#if}}`/`{{#each}}`, `{{else}}` and closing in the skeleton; refused in
 * a template's text. The skeleton holds every branch in turn while a document prints one, so a
 * block may open and close only where the HTML around it reads the same either way: in text, not
 * inside a tag, a `<title>` or a `<style>` (html.ts).
 */
export const BLOCK_MARK = '\u0001';

/** A template is hand-made HTML; anything longer is not one (the register's body cap is 256 KB). */
export const MAX_TEMPLATE_CHARS = 200_000;

type Problems = string[];

const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

const describe = (node: hbs.AST.Node): string => {
  const line = node.loc?.start?.line;
  return line ? ` (line ${line})` : '';
};

const pathOf = (path: hbs.AST.PathExpression): string =>
  path.parts.length === 0 ? 'this' : path.parts.join('.');

const stripped = (...flags: (hbs.AST.StripFlags | undefined)[]) =>
  flags.some((f) => f?.open || f?.close);

/**
 * A plain path at the current level, or null with the problem said: no `../`, no `@data`, no
 * literals, no helpers.
 */
function plainPath(
  expression: hbs.AST.Expression | hbs.AST.PathExpression,
  node: hbs.AST.Node,
  problems: Problems,
): string | null {
  const path = expression as hbs.AST.PathExpression;
  if (path.type !== 'PathExpression' || path.data || path.depth > 0) {
    problems.push(`Only names of this document's variables can be used${describe(node)}.`);
    return null;
  }
  return pathOf(path);
}

interface WalkOut {
  skeleton: string[];
  top: Set<string>;
  problems: Problems;
}

function walk(
  body: readonly hbs.AST.Statement[],
  scope: Scope,
  depth: number,
  out: WalkOut,
): TemplateNode[] {
  const nodes: TemplateNode[] = [];
  for (const statement of body) {
    switch (statement.type) {
      case 'ContentStatement': {
        const value = (statement as hbs.AST.ContentStatement).value;
        if (value.includes(MARK) || value.includes(BLOCK_MARK)) {
          out.problems.push('The template holds a NUL or other control character.');
        }
        nodes.push({ type: 'text', value });
        out.skeleton.push(value);
        break;
      }
      case 'CommentStatement':
        // `{{! … }}` renders nothing.
        break;
      case 'MustacheStatement': {
        const m = statement as hbs.AST.MustacheStatement;
        out.skeleton.push(MARK);
        if (!m.escaped) {
          out.problems.push(`Raw output ({{{…}}}) is not allowed${describe(m)}.`);
          break;
        }
        if (m.params.length > 0 || (m.hash?.pairs.length ?? 0) > 0 || stripped(m.strip)) {
          out.problems.push(
            `{{${(m.path as hbs.AST.PathExpression).original ?? '…'}}} must be a plain variable${describe(m)}.`,
          );
          break;
        }
        const path = plainPath(m.path, m, out.problems);
        if (path === null) break;
        if (!scope.scalars.includes(path)) {
          out.problems.push(`{{${path}}} is not a variable here${describe(m)}.`);
          break;
        }
        nodes.push({ type: 'var', path });
        break;
      }
      case 'BlockStatement': {
        const b = statement as hbs.AST.BlockStatement;
        const helper = b.path.original;
        out.skeleton.push(BLOCK_MARK);
        const shapeOk =
          b.path.type === 'PathExpression' &&
          (helper === 'if' || helper === 'each') &&
          b.params.length === 1 &&
          (b.hash?.pairs.length ?? 0) === 0 &&
          (b.program?.blockParams?.length ?? 0) === 0 &&
          !stripped(b.openStrip, b.inverseStrip, b.closeStrip);
        if (!shapeOk) {
          out.problems.push(
            `Only {{#if block}} and {{#each list}} over this document's names are allowed${describe(b)}.`,
          );
          break;
        }
        const path = plainPath(b.params[0]!, b, out.problems);
        if (path === null) break;
        const inverse = b.inverse as (hbs.AST.Program & { chained?: boolean }) | undefined;
        if (helper === 'if') {
          if (!(scope.blocks ?? []).includes(path)) {
            out.problems.push(
              `{{#if ${path}}}: ${path} is not an optional block here${describe(b)}.`,
            );
            break;
          }
          if (inverse?.chained) {
            out.problems.push(`{{else if}} is not allowed; nest the blocks${describe(b)}.`);
            break;
          }
          const then = walk(b.program?.body ?? [], scope, depth + 1, out);
          out.skeleton.push(BLOCK_MARK);
          const otherwise = walk(inverse?.body ?? [], scope, depth + 1, out);
          out.skeleton.push(BLOCK_MARK);
          nodes.push({ type: 'if', path, then, otherwise });
          break;
        }
        // Own entries only: `{{#each constructor}}` names no list.
        const item = scope.lists && hasOwn(scope.lists, path) ? scope.lists[path] : undefined;
        if (!item) {
          out.problems.push(`{{#each ${path}}}: ${path} is not a list here${describe(b)}.`);
          break;
        }
        if (inverse && inverse.body.length > 0) {
          out.problems.push(`{{#each}} takes no {{else}}${describe(b)}.`);
          break;
        }
        const inner = walk(b.program?.body ?? [], item, depth + 1, out);
        out.skeleton.push(BLOCK_MARK);
        nodes.push({ type: 'each', path, body: inner });
        break;
      }
      case 'PartialStatement': {
        const p = statement as hbs.AST.PartialStatement;
        out.skeleton.push(MARK);
        const name = p.name.type === 'PathExpression' ? p.name.original : null;
        // Own entries only: `{{> constructor}}` names no partial.
        const partial: CodePartial | undefined =
          name !== null && scope.partials && hasOwn(scope.partials, name)
            ? scope.partials[name]
            : undefined;
        if (!name || !partial || p.params.length > 0 || (p.hash?.pairs.length ?? 0) > 0) {
          out.problems.push(
            `{{> ${name ?? '…'}}} is not a block of this document here${describe(p)}.`,
          );
          break;
        }
        if (stripped(p.strip)) {
          out.problems.push(`Whitespace control (~) is not allowed${describe(p)}.`);
          break;
        }
        if (depth === 0) out.top.add(name);
        else if (partial.locked) {
          out.problems.push(
            `{{> ${name}}} is a statutory block: it stands outside every {{#if}} and {{#each}}${describe(p)}.`,
          );
          break;
        }
        nodes.push({ type: 'partial', name, partial });
        break;
      }
      default:
        out.problems.push(`This kind of {{…}} is not allowed${describe(statement)}.`);
    }
  }
  return nodes;
}

/**
 * The template checked against its document's variables; the problems in words, or the parsed
 * template. Problems are about the language only; the HTML and CSS are `html.ts`'s.
 */
export function parseDocumentTemplate(
  source: string,
  variables: Scope,
): { ok: true; template: ParsedTemplate } | { ok: false; problems: string[] } {
  if (source.length > MAX_TEMPLATE_CHARS) {
    return {
      ok: false,
      problems: [`The template is longer than ${MAX_TEMPLATE_CHARS} characters.`],
    };
  }
  let program: hbs.AST.Program;
  try {
    program = Handlebars.parseWithoutProcessing(source);
  } catch (error) {
    return {
      ok: false,
      problems: [`The template is not valid: ${(error as Error).message.split('\n')[0]}`],
    };
  }
  const out: WalkOut = { skeleton: [], top: new Set<string>(), problems: [] };
  const nodes = walk(program.body, variables, 0, out);
  if (out.problems.length > 0) return { ok: false, problems: [...new Set(out.problems)] };
  return {
    ok: true,
    template: { nodes, skeleton: out.skeleton.join(''), topLevelPartials: out.top },
  };
}

/** A path's value from a scope's object: own properties only; null past a missing step. */
export function lookup(context: unknown, path: string): unknown {
  if (path === 'this') return context;
  let value: unknown = context;
  for (const part of path.split('.')) {
    if (value === null || value === undefined || typeof value !== 'object') return null;
    if (!hasOwn(value, part)) return null;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

const truthy = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.length > 0
    : value !== null && value !== undefined && value !== false && value !== '' && value !== 0;

function text(value: unknown, path: string, escape: (s: string) => string): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return escape(value);
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return escape(String(value));
  }
  // A variable set promises printable values; anything else is the code's mistake.
  throw new AppError('TEMPLATE_INVALID', 500, `{{${path}}} is not a printable value.`);
}

/** The parsed template over the variables; values escaped by `escape`, partials as rendered. */
export function renderNodes(
  nodes: readonly TemplateNode[],
  context: Readonly<Record<string, unknown>>,
  escape: (value: string) => string,
): string {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += node.value;
        break;
      case 'var':
        out += text(lookup(context, node.path), node.path, escape);
        break;
      case 'if':
        out += renderNodes(
          truthy(lookup(context, node.path)) ? node.then : node.otherwise,
          context,
          escape,
        );
        break;
      case 'each': {
        const items = lookup(context, node.path);
        if (items === null || items === undefined) break;
        if (!Array.isArray(items)) {
          throw new AppError('TEMPLATE_INVALID', 500, `${node.path} is not a list.`);
        }
        for (const item of items) {
          out += renderNodes(node.body, item as Record<string, unknown>, escape);
        }
        break;
      }
      case 'partial':
        out += node.partial.render(context);
        break;
    }
  }
  return out;
}
