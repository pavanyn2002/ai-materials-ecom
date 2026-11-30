// What the source check reads (R3-02, docs/design/i18n.md §8): the English a source file shows on
// its own, and the project files it imports. Static: TypeScript's parser only, nothing is run.
//
// A file shows English when it has, outside src/i18n:
// - JSX text with letters;
// - a text prop (aria-label, placeholder, title, label, …) or a JSX child expression holding a
//   string with letters and a space or a capital (`{ok ? 'Saved' : 'Try again'}`), and the same in
//   `metadata` and in what `generateMetadata` returns;
// - anywhere else, a string that starts like a word (`'Paid'`, `'Order placed'`), except a literal
//   passed straight to a call (`t('key')`, `new Error('…')`), a type, an import or a property name.
// A statement or property after a comment containing `i18n-ignore: <reason>` is skipped (codes,
// proper names in data); JSX text has no such escape.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';

/** Props whose string is shown to people (or read out by a screen reader). */
export const TEXT_PROPS = new Set([
  'aria-label',
  'aria-description',
  'aria-roledescription',
  'aria-valuetext',
  'alt',
  'placeholder',
  'title',
  'label',
  'lede',
  'eyebrow',
  'heading',
  'description',
  'text',
  'hint',
  'summary',
  'caption',
  'legend',
  'empty',
  'emptyText',
  'actionLabel',
  'cta',
  'sentence',
  'subtitle',
  'note',
  'help',
  'confirm',
  'message',
  'prompt',
]);

/** Text a person reads: letters, and a space or a capital first letter (not a key or a class). */
export const prose = (text: string): boolean => {
  const trimmed = text.trim();
  return /[A-Za-z]{2,}/.test(trimmed) && (/\s/.test(trimmed) || /^[A-Z]/.test(trimmed));
};

/** A string that starts like a word: `Paid`, `Order placed` (not `GET`, `en-IN`, `btn btn--x`). */
export const wordLike = (text: string): boolean => /^[A-Z][a-z]/.test(text.trim());

/** Two lowercase words in a row (` off a cart of `), but not a class list (`btn btn--sm`). */
export const sentenceLike = (text: string): boolean => /\b[a-z]{2,} [a-z]{2,}\b(?![-_])/.test(text);

/** English in code: a word-like start or a run of words. */
const codeText = (text: string): boolean => wordLike(text) || sentenceLike(text);

type Mode = 'shown' | 'code';

/** A sentence: a capitalised word, then more words. */
const SENTENCE = /^[A-Z][a-z’']*( [A-Za-z’'.,;:()₹0-9-]+){2,}/;
/** Calls whose text arguments are for developers or are keys, never shown as given. */
const DEVELOPER_CALLS =
  /(^|\.)(Error|TypeError|RangeError|AppError|t|rich|getT|serverT|translator|log|warn|error|info|debug|describe|it|test|expect|toBe|toContain|toEqual|toMatch|querySelector|getByText|getByRole)$/;

const parse = (path: string) =>
  ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);

function ignored(file: ts.SourceFile, node: ts.Node): boolean {
  const ranges = ts.getLeadingCommentRanges(file.text, node.getFullStart()) ?? [];
  return ranges.some((range) => file.text.slice(range.pos, range.end).includes('i18n-ignore'));
}

const isLiteral = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

/** Every piece of English a file shows, as `line: text`. */
export function englishIn(path: string): string[] {
  const file = parse(path);
  const found: string[] = [];
  const at = (node: ts.Node, text: string) =>
    found.push(
      `${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${text.trim()}`,
    );
  const literal = (node: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral, mode: Mode) => {
    if (mode === 'shown' ? prose(node.text) : codeText(node.text)) at(node, node.text);
  };

  const visit = (node: ts.Node, mode: Mode, metadata = false): void => {
    if (ignored(file, node) && !ts.isJsxText(node)) return;
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node)) {
      return;
    }
    if (ts.isInterfaceDeclaration(node) || (ts.isExpressionStatement(node) && isDirective(node))) {
      return;
    }
    if (ts.isJsxText(node)) {
      if (/[A-Za-z]{2,}/.test(node.text)) at(node, node.text);
      return;
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(file);
      const init = node.initializer;
      // Class names are never text.
      if (!init || name === 'className') return;
      if (ts.isStringLiteral(init)) {
        if (TEXT_PROPS.has(name) && prose(init.text)) at(init, `${name}="${init.text}"`);
        return;
      }
      visit(init, TEXT_PROPS.has(name) ? 'shown' : 'code');
      return;
    }
    if (ts.isJsxExpression(node)) {
      const parent = node.parent;
      const child = parent && (ts.isJsxElement(parent) || ts.isJsxFragment(parent));
      node.forEachChild((inner) => visit(inner, child ? 'shown' : mode));
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      visit(node.expression, 'code');
      // A sentence handed to a helper (`fileProblem('There is …')`) is shown; a key, a class, a
      // URL or a developer's message (`new Error('…')`, `t('key')`) is not.
      const quiet = DEVELOPER_CALLS.test(node.expression.getText(file));
      for (const argument of node.arguments ?? []) {
        const text = isLiteral(argument)
          ? argument.text
          : ts.isTemplateExpression(argument)
            ? [argument.head.text, ...argument.templateSpans.map((s) => s.literal.text)].join(' ')
            : null;
        if (text !== null && !quiet && SENTENCE.test(text)) at(argument, argument.getText(file));
        if (ts.isTemplateExpression(argument)) {
          argument.templateSpans.forEach((span) => visit(span.expression, 'code'));
        } else if (!isLiteral(argument)) visit(argument, 'code');
      }
      return;
    }
    if (ts.isTaggedTemplateExpression(node) || ts.isElementAccessExpression(node)) return;
    if (isLiteral(node)) {
      literal(node, mode);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const text = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(
        ' ',
      );
      if (mode === 'shown' ? prose(text) : wordLike(node.head.text) || sentenceLike(text)) {
        at(node, node.getText(file));
      }
      node.templateSpans.forEach((span) => visit(span.expression, 'code'));
      return;
    }
    if (ts.isPropertyAssignment(node)) {
      visit(node.initializer, mode, metadata);
      return;
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      visit(node.initializer, node.name.getText(file) === 'metadata' ? 'shown' : mode);
      return;
    }
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'generateMetadata' && node.body) {
      node.body.forEachChild((child) => visit(child, 'code', true));
      return;
    }
    if (ts.isReturnStatement(node) && metadata && node.expression) {
      visit(node.expression, 'shown');
      return;
    }
    if (ts.isEnumMember(node) || ts.isCaseClause(node) || ts.isLiteralTypeNode(node)) return;
    if (ts.isBinaryExpression(node)) {
      const comparison = [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
      ].includes(node.operatorToken.kind);
      if (comparison) return;
    }
    node.forEachChild((child) => visit(child, mode, metadata));
  };
  visit(file, 'code');
  return found;
}

function isDirective(node: ts.ExpressionStatement): boolean {
  return ts.isStringLiteral(node.expression) && /^use (client|server)$/.test(node.expression.text);
}

/** The project files a file imports by relative path, with the names it imports. */
export function importsOf(path: string): { target: string; names: string[] }[] {
  const file = parse(path);
  const out: { target: string; names: string[] }[] = [];
  file.forEachChild((node) => {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return;
    const spec = node.moduleSpecifier;
    if (!spec || !ts.isStringLiteral(spec) || !spec.text.startsWith('.')) return;
    if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) return;
    const base = resolve(dirname(path), spec.text);
    const target = [
      `${base}.ts`,
      `${base}.tsx`,
      join(base, 'index.ts'),
      join(base, 'index.tsx'),
    ].find(existsSync);
    if (!target) return;
    const names: string[] = [];
    const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : undefined;
    if (bindings && ts.isNamedImports(bindings)) {
      bindings.elements.forEach((element) => names.push(element.name.text));
    }
    out.push({ target, names });
  });
  return out;
}

const directive = (path: string, name: 'client' | 'server') =>
  new RegExp(`^(\\s|//[^\\n]*\\n)*['"]use ${name}['"]`).test(readFileSync(path, 'utf8'));

export const isClient = (path: string): boolean => directive(path, 'client');
export const isServerAction = (path: string): boolean => directive(path, 'server');

/** Every file a client component brings into the browser's bundle (server actions are calls). */
export function clientGraph(files: string[]): Set<string> {
  const reached = new Set<string>();
  const queue = files.filter(isClient);
  while (queue.length) {
    const path = queue.pop() as string;
    if (reached.has(path)) continue;
    reached.add(path);
    for (const { target } of importsOf(path)) {
      if (!isServerAction(target)) queue.push(target);
    }
  }
  return reached;
}
