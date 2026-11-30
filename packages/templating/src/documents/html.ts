// The HTML a document template may hold (docs/design/adaptability.md §6.4): plain document markup
// from an allow-list, no scripts, links, forms, frames, comments or event attributes, images only
// as embedded `data:` pictures (the renderer has the network off), `{{…}}` only in text. And the
// text a reader sees, for the statutory check: what the PDF's text layer holds, taken from the
// HTML before it is printed (the repository has no PDF text extractor; the CSS that could hide
// printed text is refused, so the HTML's visible text is the PDF's). Pure.
import { sanitiseDeclarations, sanitiseStylesheet } from './css';
import { BLOCK_MARK, MARK } from './language';

/** Whether skeleton text holds a value, a partial or a block's edge. */
const marked = (text: string) => text.includes(MARK) || text.includes(BLOCK_MARK);

/**
 * `<` or `</` right before a `{{…}}`: what prints there (a value's letters, a branch's text) would
 * finish a tag the skeleton reads as text (`<{{name}}` with name `img src=x onerror=…`).
 */
const opensTag = (text: string) =>
  ['<', '</'].some((open) => text.includes(open + MARK) || text.includes(open + BLOCK_MARK));

const TAGS = new Set([
  'html',
  'head',
  'body',
  'title',
  'meta',
  'style',
  'div',
  'span',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'colgroup',
  'col',
  'strong',
  'em',
  'b',
  'i',
  'u',
  'small',
  'sup',
  'sub',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'section',
  'header',
  'footer',
  'main',
  'article',
  'aside',
  'address',
  'blockquote',
  'figure',
  'figcaption',
  'img',
]);

const ATTRIBUTES = new Set([
  'class',
  'style',
  'colspan',
  'rowspan',
  'lang',
  'dir',
  'id',
  'alt',
  'width',
  'height',
  'src',
  'charset',
]);

/** Embedded pictures only: the PDF renderer fetches nothing (media.md §6). SVG can script. */
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/;

/** Elements whose content is not printed. */
const UNPRINTED = new Set(['head', 'title', 'style', 'script', 'template', 'noscript', 'textarea']);

export interface Tag {
  name: string;
  closing: boolean;
  attributes: { name: string; value: string | null }[];
  /** The tag's own text, `<…>`. */
  raw: string;
}

export type HtmlPart =
  | { kind: 'text'; text: string }
  | { kind: 'tag'; tag: Tag }
  /** `<style>`'s, `<title>`'s or `<script>`'s text. */
  | { kind: 'raw'; element: string; text: string }
  | { kind: 'other'; raw: string };

const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;

function parseTag(html: string, start: number): { tag: Tag; end: number } | null {
  const closing = html[start + 1] === '/';
  const nameMatch = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(html.slice(start + (closing ? 2 : 1)));
  if (!nameMatch) return null;
  let i = start + (closing ? 2 : 1) + nameMatch[0].length;
  const attributes: Tag['attributes'] = [];
  const done = (end: number) => ({
    tag: { name: nameMatch[0].toLowerCase(), closing, attributes, raw: html.slice(start, end) },
    end,
  });
  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i]!)) i += 1;
    if (html[i] === '>') return done(i + 1);
    if (html[i] === '/' && html[i + 1] === '>') return done(i + 2);
    ATTRIBUTE.lastIndex = i;
    const m = ATTRIBUTE.exec(html);
    if (!m || m[0].length === 0) {
      // A stray character inside the tag: keep scanning so the tag still ends where HTML says.
      attributes.push({ name: html[i]!, value: null });
      i += 1;
      continue;
    }
    attributes.push({ name: m[1]!.toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? null });
    i += m[0].length;
  }
  return null;
}

/** The HTML in order: text, tags, the text of unprinted elements and anything else (`<!…>`). */
export function scanHtml(html: string): HtmlPart[] {
  const parts: HtmlPart[] = [];
  let text = '';
  const flush = () => {
    if (text) parts.push({ kind: 'text', text });
    text = '';
  };
  let i = 0;
  while (i < html.length) {
    const c = html[i]!;
    if (c !== '<') {
      text += c;
      i += 1;
      continue;
    }
    if (html.startsWith('<!--', i)) {
      flush();
      const end = html.indexOf('-->', i + 4);
      const stop = end < 0 ? html.length : end + 3;
      parts.push({ kind: 'other', raw: html.slice(i, stop) });
      i = stop;
      continue;
    }
    // `<!…>`, `<?…>` and `</` not followed by a letter (`</ x>`, `</>`): the browser reads a
    // bogus comment to the next `>`, whatever quotes stand before it, so this scanner must too:
    // read as text, `</ <p class="><script>…">` would hide a script inside an attribute.
    if (
      html[i + 1] === '!' ||
      html[i + 1] === '?' ||
      (html[i + 1] === '/' && !/[a-zA-Z]/.test(html[i + 2] ?? ''))
    ) {
      flush();
      const end = html.indexOf('>', i);
      const stop = end < 0 ? html.length : end + 1;
      parts.push({ kind: 'other', raw: html.slice(i, stop) });
      i = stop;
      continue;
    }
    const parsed = parseTag(html, i);
    if (!parsed) {
      text += c;
      i += 1;
      continue;
    }
    flush();
    parts.push({ kind: 'tag', tag: parsed.tag });
    i = parsed.end;
    const name = parsed.tag.name;
    if (!parsed.tag.closing && ['style', 'title', 'script', 'textarea'].includes(name)) {
      // Searched from here, case-insensitively: lowercasing the document for each element made
      // the scan quadratic (R3-11 TPL-1), and lowercasing can change a string's length.
      const closer = new RegExp(`</${name}`, 'gi');
      closer.lastIndex = i;
      const close = closer.exec(html)?.index ?? -1;
      const stop = close < 0 ? html.length : close;
      parts.push({ kind: 'raw', element: name, text: html.slice(i, stop) });
      i = stop;
    }
  }
  flush();
  return parts;
}

/**
 * Problems with a template's HTML, from its skeleton (each `{{…}}` a MARK): tags and attributes
 * off the list, comments, `{{…}}` inside a tag or a `<style>`, and CSS the sanitiser would change.
 */
export function htmlProblems(skeleton: string): string[] {
  const problems: string[] = [];
  for (const part of scanHtml(skeleton)) {
    if (part.kind === 'other') {
      if (/^<!doctype html\s*>$/i.test(part.raw)) continue;
      problems.push(
        part.raw.startsWith('<!--')
          ? 'HTML comments are not allowed.'
          : `${part.raw.slice(0, 20)} is not allowed.`,
      );
      continue;
    }
    if (part.kind === 'raw') {
      if (part.element === 'title') {
        // A value or a partial prints as the title's text; a branch could leave the title out
        // and what the skeleton reads as its text would be markup.
        if (part.text.includes(BLOCK_MARK)) {
          problems.push('{{#if}}, {{else}} and {{#each}} cannot open or close inside <title>.');
        }
        continue;
      }
      if (part.element !== 'style') continue;
      if (marked(part.text)) problems.push('{{…}} cannot stand inside <style>.');
      else problems.push(...sanitiseStylesheet(part.text).removed.map((r) => `CSS ${r}.`));
      continue;
    }
    if (part.kind === 'text') {
      if (opensTag(part.text)) problems.push('{{…}} cannot follow < (it would make a tag).');
      continue;
    }
    const { tag } = part;
    if (marked(tag.raw)) {
      problems.push(`{{…}} can stand in text only, not inside <${tag.name}>.`);
      continue;
    }
    if (!TAGS.has(tag.name)) {
      problems.push(`<${tag.name}> is not allowed.`);
      continue;
    }
    if (tag.closing) continue;
    for (const { name, value } of tag.attributes) {
      if (!ATTRIBUTES.has(name)) {
        problems.push(`The ${name} attribute is not allowed (on <${tag.name}>).`);
      } else if (name === 'src' && (tag.name !== 'img' || !DATA_IMAGE.test(value ?? ''))) {
        problems.push('Images must be embedded PNG, JPEG, GIF or WebP data, not links.');
      } else if (name === 'charset' && tag.name !== 'meta') {
        problems.push(`The charset attribute belongs on <meta> (not <${tag.name}>).`);
      } else if (name === 'style') {
        problems.push(...styleAttribute(value).removed.map((r) => `CSS ${r}.`));
      }
    }
    if (tag.name === 'img' && !tag.attributes.some((a) => a.name === 'src')) {
      problems.push('An image needs its embedded data.');
    }
  }
  return [...new Set(problems)];
}

/**
 * A `style` attribute's declarations as the browser reads them. It decodes character references
 * in an attribute before the CSS sees it (`display:&#110;one`, `u&#114;l(…)`, `&#92;` for an
 * escape), so a value holding `&` is refused whole rather than read as written.
 */
function styleAttribute(value: string | null): { css: string; removed: string[] } {
  if (value?.includes('&')) {
    return { css: '', removed: ['character references (&…;) in a style attribute (not allowed)'] };
  }
  return sanitiseDeclarations(value ?? '');
}

/** A start tag written again from its attributes, each value double-quoted. */
const tagOf = (tag: Tag) =>
  `<${tag.name}${tag.attributes
    .map((a) =>
      a.value === null ? ` ${a.name}` : ` ${a.name}="${a.value.replace(/"/g, '&quot;')}"`,
    )
    .join('')}>`;

/**
 * The rendered document with its CSS sanitised (`<style>` elements and `style` attributes): the
 * same text when the CSS is clean, which a template's checks made sure of; this is the guard
 * behind them.
 */
export function sanitiseHtmlStyles(html: string): string {
  let out = '';
  for (const part of scanHtml(html)) {
    if (part.kind === 'text') out += part.text;
    else if (part.kind === 'other') out += part.raw;
    else if (part.kind === 'raw') {
      out += part.element === 'style' ? sanitiseStylesheet(part.text).css : part.text;
    } else {
      const { tag } = part;
      const styles = tag.attributes.filter((a) => a.name === 'style');
      if (tag.closing || styles.every((a) => styleAttribute(a.value).css === (a.value ?? ''))) {
        out += tag.raw;
        continue;
      }
      // Written again from its attributes: a pattern over the raw tag could find `style=` inside
      // another attribute's quoted value.
      out += tagOf({
        ...tag,
        attributes: tag.attributes.map((a) =>
          a.name === 'style' ? { name: a.name, value: styleAttribute(a.value).css } : a,
        ),
      });
    }
  }
  return out;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });

/**
 * The text a reader of the printed document sees, whitespace collapsed: text outside `<head>`,
 * `<title>`, `<style>` and other unprinted elements, comments dropped, entities decoded. Tags
 * count as spaces.
 */
export function visibleText(html: string): string {
  const pieces: string[] = [];
  let hidden = 0;
  for (const part of scanHtml(html)) {
    if (part.kind === 'tag') {
      if (UNPRINTED.has(part.tag.name)) {
        hidden = Math.max(0, hidden + (part.tag.closing ? -1 : 1));
      }
      pieces.push(' ');
    } else if (part.kind === 'text' && hidden === 0) pieces.push(decode(part.text));
    else pieces.push(' ');
  }
  return pieces.join('').replace(/\s+/g, ' ').trim();
}
