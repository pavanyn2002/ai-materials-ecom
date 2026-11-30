// The CSS sanitiser for document templates (docs/design/adaptability.md §6.4, CD-14): inline CSS
// only, and only what styles a printed page. It removes at-rules (`@import`, `@font-face`, …),
// anything that reaches out or computes (`url()`, `expression()`, `var()`, `calc()`, escapes),
// and the plain ways of hiding text (adaptability.md §6.4.1 lists what it cannot see): `display:
// none`, `visibility`, low `opacity`, tiny or relative shrinking font sizes, positioning
// (`position: fixed` or `absolute` off the page), transforms, clipping, negative margins and
// transparent colours. Properties not on the list are removed too. Clean CSS without comments
// comes back character for character, so today's frames render unchanged. Pure.

/**
 * The class the invoice's locked statutory block prints the supplier's (or service provider's)
 * name and {Brand}'s name in (consumer-protection-2026.md CP4).
 */
export const STATUTORY_PARTY_CLASS = 'statutory-party';

/**
 * Each party's name's own style (CP4): the shipped body's size, bold. Inline and `!important`, it
 * wins over anything a template's stylesheet says, `!important` or not, whatever the stylesheet
 * does to the name's paragraph, so the names print at one size. Clean CSS, so the sanitiser keeps
 * it on the rendered document as written.
 */
export const STATUTORY_PARTY_STYLE = 'font-size:12px !important;font-weight:700 !important';

/**
 * Why a rule may not stand, or null: a selector naming the parties' class, or matching on the
 * class attribute (which can name it in part). The inline style keeps the names' size and weight
 * whatever; this keeps a template from styling them otherwise (colour, spacing, case) (CP4).
 */
function statutoryPartyRule(selector: string): string | null {
  const names = selector.toLowerCase().includes(STATUTORY_PARTY_CLASS);
  const byAttribute = /\[\s*class\b/i.test(selector);
  if (!names && !byAttribute) return null;
  return 'the parties’ names on an invoice print at one size: a template may not style them';
}

export interface Sanitised {
  css: string;
  /** What was removed, as `property: value (why)`, for the author. */
  removed: string[];
}

const PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'font',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-align',
  'text-decoration',
  'text-transform',
  'vertical-align',
  'white-space',
  'word-break',
  'overflow-wrap',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'width',
  'min-width',
  'max-width',
  'height',
  'min-height',
  'max-height',
  'display',
  'flex',
  'flex-wrap',
  'flex-direction',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'gap',
  'row-gap',
  'column-gap',
  'align-items',
  'align-self',
  'justify-content',
  'table-layout',
  'caption-side',
  'empty-cells',
  'list-style',
  'list-style-type',
  'list-style-position',
  'page-break-before',
  'page-break-after',
  'page-break-inside',
  'break-before',
  'break-after',
  'break-inside',
  'box-sizing',
  'float',
  'clear',
  'object-fit',
  'opacity',
]);

const BORDER =
  /^border(-(top|right|bottom|left))?(-(width|style|color))?$|^border-(collapse|spacing|radius)$|^border-(top|bottom)-(left|right)-radius$/;

/** Anything that reaches out, computes or obfuscates. */
const FORBIDDEN_VALUE =
  /url\s*\(|\bsrc\s*\(|\bimage\s*\(|expression\s*\(|javascript:|var\s*\(|env\s*\(|attr\s*\(|calc\s*\(|@import|\\|<|image-set|element\s*\(/i;

/**
 * The smallest readable size: 6 px (CD-14), 4.5 pt, one root em (the root itself is at least
 * 6 px: a template can set it through `<html style>` or `*`, so half a root em could be 3 px).
 */
const MIN_PX = 6;

/** `display` values that lay text out; any other may hide it (`none`, `table-column`, …). */
const DISPLAY =
  /^(block|inline|inline-block|flex|inline-flex|flow-root|list-item|contents|table|inline-table|table-row|table-cell|table-caption|table-row-group|table-header-group|table-footer-group|inherit|initial)$/;

/** Text below this alpha is out of sight, as `opacity` below it is. */
const MIN_ALPHA = 0.5;

/** Absolute size keywords (each at least 9 px) and `larger`. */
const KEYWORD_SIZE = /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger)$/i;

/** Whether a font-size token makes text too small to read, or shrinks it relatively. */
function tooSmall(token: string): boolean {
  const t = token.toLowerCase();
  if (t === 'smaller') return true;
  if (KEYWORD_SIZE.test(t) || t === 'inherit' || t === 'initial') return false;
  const match = /^(\d*\.?\d+)(px|pt|rem|em|%)?$/.exec(t);
  if (!match) return true;
  const n = Number(match[1]);
  switch (match[2]) {
    case 'px':
      return n < MIN_PX;
    case 'pt':
      return n < MIN_PX * 0.75;
    case 'rem':
      return n < 1;
    // Relative to the parent: below one em nests into nothing, so it is not allowed.
    case 'em':
      return n < 1;
    case '%':
      return n < 100;
    default:
      return true;
  }
}

/**
 * The size in a `font` shorthand (`12px/1.5 system-ui`), or null when it has none: a size
 * keyword, zero, or any number that is not a bare weight (`0.1vw`, `1e-1px`, `.01in` among them;
 * `tooSmall` refuses the units it does not know).
 */
function fontShorthandSize(value: string): string | null {
  for (const part of value.split(/\s+/)) {
    const size = part.split('/')[0]!;
    if (KEYWORD_SIZE.test(size) || size.toLowerCase() === 'smaller') return size;
    if (/^0*\.?0+$/.test(size)) return size;
    if (/^[+-]?\.?\d/.test(size) && !/^\d*\.?\d+$/.test(size)) return size;
  }
  return null;
}

/**
 * A negative number: `-` before a digit, not inside a name. `0-999px` is two numbers to the
 * browser (`margin:0-999px` is `margin: 0 -999px`); `10px-5px` is one odd unit.
 */
const NEGATIVE = /(^|[^a-z_-])-(\d|\.\d)/i;

/** The alpha values a colour names, 0 to 1: `#rgba`, `#rrggbbaa`, `rgba(…, a)`, `… / a)`. */
function alphas(value: string): number[] {
  const alpha = (token: string) => {
    const m = /^(\d*\.?\d+)(%?)$/.exec(token.trim());
    return m ? Number(m[1]) / (m[2] ? 100 : 1) : 0;
  };
  const out: number[] = [];
  for (const m of value.matchAll(/#([0-9a-f]{4}|[0-9a-f]{8})\b/g)) {
    const hex = m[1]!;
    out.push(hex.length === 4 ? parseInt(hex[3]!, 16) / 15 : parseInt(hex.slice(6), 16) / 255);
  }
  for (const m of value.matchAll(/\/([^/)]*)\)/g)) out.push(alpha(m[1]!));
  for (const m of value.matchAll(/(?:rgba?|hsla?)\(([^)]*)\)/g)) {
    const args = m[1]!.split(',');
    if (args.length === 4) out.push(alpha(args[3]!));
  }
  return out;
}

/** A colour nobody sees: `transparent`, or an alpha of zero. */
function invisibleColour(value: string): boolean {
  const v = value.toLowerCase();
  if (/\btransparent\b/.test(v)) return true;
  if (/#([0-9a-f]{3}0|[0-9a-f]{6}00)\b/.test(v)) return true;
  // rgba(r, g, b, 0) / hsla(h, s, l, 0), or the alpha after a slash: rgb(r g b / 0)
  return (
    /(rgba?|hsla?)\(\s*[^,)]+,[^,)]+,[^,)]+,\s*0*\.?0+%?\s*\)/.test(v) ||
    /(rgba?|hsla?)\([^)]*\/\s*0*\.?0+%?\s*\)/.test(v)
  );
}

/** Why a declaration goes, or null to keep it. */
function rejection(property: string, rawValue: string, selector: string | null): string | null {
  const value = rawValue.replace(/!important\s*$/i, '').trim();
  if (!PROPERTIES.has(property) && !BORDER.test(property)) return 'not allowed';
  if (value === '') return 'empty';
  if (FORBIDDEN_VALUE.test(value)) return 'remote or computed values are not allowed';
  const v = value.toLowerCase();
  if (property === 'display' && /\bnone\b/.test(v)) return 'it hides text';
  // `table-column` and its group are not rendered, as if `none`.
  if (property === 'display' && !DISPLAY.test(v)) return 'it can hide text';
  if (property === 'opacity') {
    const n = /^(\d*\.?\d+)(%?)$/.exec(v);
    if (!n || Number(n[1]) / (n[2] ? 100 : 1) < 0.5) return 'it hides text';
  }
  if (/^(margin|padding|letter-spacing|word-spacing)/.test(property) && NEGATIVE.test(v)) {
    return 'negative spacing can push text out of sight';
  }
  if (property === 'font-size' && tooSmall(v)) return 'text this small cannot be read';
  if (property === 'font') {
    const size = fontShorthandSize(v);
    if (size && tooSmall(size)) return 'text this small cannot be read';
  }
  if (
    (property === 'font' || property === 'font-size') &&
    selector !== null &&
    /(^|[\s,>+~])(html|:root)\b/i.test(selector)
  ) {
    return 'the page’s root size is fixed';
  }
  if (/color$|^background$/.test(property) && invisibleColour(v)) return 'it hides text';
  // Text a little short of transparent is as unread (`rgb(0 0 0 / 1%)`, `oklch(… / 0)`).
  if (property === 'color' && alphas(v).some((a) => a < MIN_ALPHA)) return 'it hides text';
  return null;
}

/**
 * The CSS without its comments, read as the browser tokenises it, or why it cannot be read the
 * same way here: a comment or a string left open; a string over a line end (the browser ends it
 * there as a bad string and reads on, so `font-family:"x⏎;display:none` would hide text); `{`,
 * `}` or `;` inside a string; brackets that do not pair, or that span a `{`, `}` or `;` (the
 * browser reads to the closing bracket, past what this sanitiser takes as a declaration's end).
 * A comment may hold a quote (`x/*"*\/;display:none`), so comments go first, as the browser's.
 * The text checked is the text printed: callers print this, not the CSS as written.
 */
function plainCss(css: string): { ok: true; text: string } | { ok: false; problem: string } {
  let text = '';
  const brackets: string[] = [];
  let i = 0;
  while (i < css.length) {
    const c = css[i]!;
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) return { ok: false, problem: 'a comment left open' };
      i = end + 2;
      continue;
    }
    if (c === '\\') {
      // An escape: kept as written (and refused where it stands), never read as a quote.
      text += css.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) {
        if (/[\n\r\f]/.test(css[j]!)) return { ok: false, problem: 'a string over a line end' };
        if (/[{};]/.test(css[j]!)) return { ok: false, problem: 'braces or ; inside a string' };
        j += css[j] === '\\' ? 2 : 1;
      }
      if (j >= css.length) return { ok: false, problem: 'a string left open' };
      text += css.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '(' || c === '[') brackets.push(c === '(' ? ')' : ']');
    else if (c === ')' || c === ']') {
      if (brackets.pop() !== c) return { ok: false, problem: 'brackets that do not pair' };
    } else if ((c === '{' || c === '}' || c === ';') && brackets.length > 0) {
      return { ok: false, problem: 'brackets that do not pair' };
    }
    text += c;
    i += 1;
  }
  if (brackets.length > 0) return { ok: false, problem: 'brackets that do not pair' };
  return { ok: true, text };
}

/** Splits at top-level `;` (outside quotes and brackets), keeping each piece's text. */
function splitDeclarations(block: string): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < block.length; i += 1) {
    const c = block[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ';' && depth === 0) {
      pieces.push(block.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(block.slice(start));
  return pieces;
}

/**
 * A declaration list (a rule's body or a `style` attribute) with what may not stay removed; the
 * text unchanged when nothing is removed (and it has no comments).
 */
export function sanitiseDeclarations(block: string, selector: string | null = null): Sanitised {
  const plain = plainCss(block);
  if (!plain.ok) return { css: '', removed: [`${block.trim()} (${plain.problem})`] };
  const pieces = splitDeclarations(plain.text);
  const removed: string[] = [];
  const kept = pieces.filter((piece) => {
    if (piece.trim() === '') return true;
    const colon = piece.indexOf(':');
    if (colon < 0) {
      removed.push(`${piece.trim()} (not a declaration)`);
      return false;
    }
    const property = piece.slice(0, colon).trim().toLowerCase();
    const value = piece.slice(colon + 1).trim();
    const why = rejection(property, value, selector);
    if (why) removed.push(`${property}: ${value} (${why})`);
    return why === null;
  });
  if (removed.length === 0) return { css: plain.text, removed };
  return { css: kept.filter((p) => p.trim() !== '').join(';'), removed };
}

/** The end of an at-rule from `start` (its `;`, or its balanced block). */
function atRuleEnd(css: string, start: number): number {
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    const c = css[i];
    if (c === ';' && depth === 0) return i + 1;
    if (c === '{') depth += 1;
    if (c === '}') {
      depth -= 1;
      if (depth <= 0) return i + 1;
    }
  }
  return css.length;
}

/** A stylesheet (a `<style>` element's text) with what may not stay removed. */
export function sanitiseStylesheet(written: string): Sanitised {
  // Comments print nothing; they go so nothing can hide between them. CSS that cannot be read
  // here as the browser reads it goes whole.
  const plain = plainCss(written);
  if (!plain.ok) return { css: '', removed: [`the stylesheet (${plain.problem})`] };
  const css = plain.text;
  const removed: string[] = [];
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (css[i] === '@') {
      const end = atRuleEnd(css, i);
      removed.push(`${css.slice(i, Math.min(end, i + 40)).trim()} (at-rules are not allowed)`);
      i = end;
      continue;
    }
    const open = css.indexOf('{', i);
    if (open < 0) {
      if (css.slice(i).trim() !== '') removed.push(`${css.slice(i).trim()} (not a rule)`);
      else out += css.slice(i);
      break;
    }
    const close = css.indexOf('}', open + 1);
    const nested = css.indexOf('{', open + 1);
    if (close < 0 || (nested >= 0 && nested < close)) {
      removed.push(`${css.slice(i, open).trim()} (not a plain rule)`);
      i = close < 0 ? css.length : atRuleEnd(css, i);
      continue;
    }
    const selector = css.slice(i, open);
    if (/[\\<@]|url\s*\(/i.test(selector)) {
      removed.push(`${selector.trim()} (not a plain selector)`);
      i = close + 1;
      continue;
    }
    const party = statutoryPartyRule(selector);
    if (party) {
      removed.push(`${selector.trim()} (${party})`);
      i = close + 1;
      continue;
    }
    const body = sanitiseDeclarations(css.slice(open + 1, close), selector);
    removed.push(...body.removed);
    out += `${selector}{${body.css}}`;
    i = close + 1;
  }
  return removed.length === 0 && css === written ? { css, removed } : { css: out, removed };
}
