// A small XML reader for files sellers upload (docs/design/seller-api.md T2, §6.4). It refuses any
// DTD or entity declaration and every entity but XML's five and character references, so an
// upload cannot expand entities or reach files or URLs (XXE); and it stops at size, depth and
// element limits before reading further.

export interface XmlElement {
  name: string;
  attributes: Readonly<Record<string, string>>;
  children: readonly XmlNode[];
}
export type XmlNode = XmlElement | string;

export interface XmlLimits {
  maxChars: number;
  maxDepth: number;
  maxElements: number;
}

export const DEFAULT_XML_LIMITS: XmlLimits = {
  maxChars: 2 * 1024 * 1024,
  maxDepth: 32,
  maxElements: 200_000,
};

/** Why a file was refused; nothing of it was used. */
export class XmlRefused extends Error {
  constructor(
    readonly reason: 'too_large' | 'too_deep' | 'too_many' | 'dtd' | 'entity' | 'malformed',
    detail: string = reason,
  ) {
    super(detail);
    this.name = 'XmlRefused';
  }
}

const NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Character data with its references resolved; any other entity is refused. */
export function decodeEntities(text: string): string {
  return text.replace(/&([^;&\s]{0,12});/g, (_whole, ref: string) => {
    if (Object.hasOwn(PREDEFINED, ref)) return PREDEFINED[ref]!;
    const numeric = /^#(x[0-9A-Fa-f]{1,6}|[0-9]{1,7})$/.exec(ref);
    if (!numeric) throw new XmlRefused('entity', `entity &${ref}; is not allowed`);
    const code = numeric[1]!.startsWith('x')
      ? parseInt(numeric[1]!.slice(1), 16)
      : parseInt(numeric[1]!, 10);
    // Tally writes its own control characters as references (e.g. &#4;); they carry no meaning.
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      throw new XmlRefused('malformed', 'bad character reference');
    }
    return code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d
      ? ''
      : String.fromCodePoint(code);
  });
}

/** Parses a whole document into its root element. */
export function parseXml(input: string, limits: XmlLimits = DEFAULT_XML_LIMITS): XmlElement {
  if (input.length > limits.maxChars) throw new XmlRefused('too_large');
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  type Open = { name: string; attributes: Record<string, string>; children: XmlNode[] };
  const stack: Open[] = [];
  let root: XmlElement | undefined;
  let elements = 0;
  let i = 0;

  const appendText = (raw: string) => {
    const top = stack.at(-1);
    if (!top) {
      if (raw.trim()) throw new XmlRefused('malformed', 'text outside the root element');
      return;
    }
    const value = decodeEntities(raw);
    if (value) top.children.push(value);
  };

  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt === -1) {
      appendText(text.slice(i));
      break;
    }
    if (lt > i) appendText(text.slice(i, lt));
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      if (end === -1) throw new XmlRefused('malformed', 'unclosed comment');
      i = end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      if (end === -1 || stack.length === 0) throw new XmlRefused('malformed', 'bad CDATA');
      stack.at(-1)!.children.push(text.slice(lt + 9, end));
      i = end + 3;
      continue;
    }
    if (text.startsWith('<!', lt))
      throw new XmlRefused('dtd', 'DTDs and declarations are not allowed');
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2);
      if (end === -1) throw new XmlRefused('malformed', 'unclosed processing instruction');
      i = end + 2;
      continue;
    }
    const gt = text.indexOf('>', lt + 1);
    if (gt === -1) throw new XmlRefused('malformed', 'unclosed tag');
    const tag = text.slice(lt + 1, gt);
    i = gt + 1;
    if (tag.startsWith('/')) {
      const name = tag.slice(1).trim();
      const open = stack.pop();
      if (!open || open.name !== name) throw new XmlRefused('malformed', `unexpected </${name}>`);
      const element: XmlElement = open;
      if (stack.length === 0) {
        if (root) throw new XmlRefused('malformed', 'more than one root element');
        root = element;
      } else stack.at(-1)!.children.push(element);
      continue;
    }
    const selfClosing = tag.endsWith('/');
    const body = selfClosing ? tag.slice(0, -1) : tag;
    const nameMatch = /^\s*([^\s/>]+)/.exec(body);
    const name = nameMatch?.[1] ?? '';
    if (!NAME.test(name)) throw new XmlRefused('malformed', 'bad element name');
    const attributes: Record<string, string> = {};
    const attrText = body.slice(nameMatch![0].length);
    const attrPattern = /\s*([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/gy;
    let consumed = 0;
    let m: RegExpExecArray | null;
    while ((m = attrPattern.exec(attrText)) !== null) {
      attributes[m[1]!] = decodeEntities(m[3] ?? m[4] ?? '');
      consumed = attrPattern.lastIndex;
    }
    if (attrText.slice(consumed).trim()) throw new XmlRefused('malformed', 'bad attribute');
    elements += 1;
    if (elements > limits.maxElements) throw new XmlRefused('too_many');
    if (stack.length + 1 > limits.maxDepth) throw new XmlRefused('too_deep');
    if (stack.length === 0 && root) throw new XmlRefused('malformed', 'more than one root element');
    const open: Open = { name, attributes, children: [] };
    if (selfClosing) {
      if (stack.length === 0) root = open;
      else stack.at(-1)!.children.push(open);
    } else stack.push(open);
  }
  if (stack.length > 0) throw new XmlRefused('malformed', `unclosed <${stack.at(-1)!.name}>`);
  if (!root) throw new XmlRefused('malformed', 'no root element');
  return root;
}

/** An element's own text, joined and trimmed. */
export const textOf = (element: XmlElement | undefined): string =>
  element
    ? element.children
        .map((c) => (typeof c === 'string' ? c : textOf(c)))
        .join('')
        .trim()
    : '';

/** Child elements, optionally by name. */
export const childElements = (element: XmlElement, name?: string): XmlElement[] =>
  element.children.filter(
    (c): c is XmlElement => typeof c !== 'string' && (name === undefined || c.name === name),
  );

/** The first descendant with this name, depth first. */
export function findFirst(element: XmlElement, name: string): XmlElement | undefined {
  for (const child of childElements(element)) {
    if (child.name === name) return child;
    const found = findFirst(child, name);
    if (found) return found;
  }
  return undefined;
}
