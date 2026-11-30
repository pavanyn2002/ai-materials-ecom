// ICU-lite messages (docs/design/i18n.md §3): the subset of ICU MessageFormat the catalogues use.
//
//   {name}                                   a value, as given (numbers are never re-formatted:
//                                            callers format money, counts and dates themselves,
//                                            so figures read the same in every language)
//   {count, plural, =0 {…} one {…} other {…}} the language's plural rules; `#` is the count
//   {kind, select, a {…} b {…} other {…}}     one branch by value
//   <tag>…</tag>                              a span the caller renders (t.rich); plain text keeps
//                                            only what is inside
//
// `{` and `}` are reserved; a `<` that does not open or close a tag is text.
//
// Here since R3-34 (`@brand/ui/i18n` re-exports it): the apps format with it, and core-api checks a
// translation pack's messages against the build's manifest with the same parser (adaptability.md
// §9). No dependencies: browsers load it.

export type MessageNode =
  | string
  | { kind: 'arg'; name: string }
  | { kind: 'hash' }
  | { kind: 'plural'; name: string; options: Readonly<Record<string, MessageNode[]>> }
  | { kind: 'select'; name: string; options: Readonly<Record<string, MessageNode[]>> }
  | { kind: 'tag'; name: string; children: MessageNode[] };

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TAG_OPEN = /^<([A-Za-z][A-Za-z0-9]*)>/;
const TAG_CLOSE = /^<\/([A-Za-z][A-Za-z0-9]*)>/;

class Parser {
  private at = 0;
  constructor(private readonly source: string) {}

  get finished(): boolean {
    return this.at === this.source.length;
  }

  fail(reason: string): never {
    throw new Error(`Message "${this.source}": ${reason} at ${this.at}`);
  }

  /** Nodes until the end, a `}` (a branch's end) or the closing tag `until`. */
  nodes(inPlural: boolean, until?: string): MessageNode[] {
    const out: MessageNode[] = [];
    let text = '';
    const flush = () => {
      if (text) out.push(text);
      text = '';
    };
    while (this.at < this.source.length) {
      const rest = this.source.slice(this.at);
      const char = rest[0] as string;
      if (char === '}') break;
      if (char === '{') {
        flush();
        out.push(this.argument(inPlural));
        continue;
      }
      if (char === '#' && inPlural) {
        flush();
        out.push({ kind: 'hash' });
        this.at += 1;
        continue;
      }
      if (char === '<') {
        const close = TAG_CLOSE.exec(rest);
        if (close) {
          if (close[1] !== until) this.fail(`unexpected </${close[1]}>`);
          break;
        }
        const open = TAG_OPEN.exec(rest);
        if (open) {
          flush();
          const name = open[1] as string;
          this.at += open[0].length;
          const children = this.nodes(inPlural, name);
          const end = TAG_CLOSE.exec(this.source.slice(this.at));
          if (!end || end[1] !== name) this.fail(`<${name}> is not closed`);
          this.at += end[0].length;
          out.push({ kind: 'tag', name, children });
          continue;
        }
      }
      text += char;
      this.at += 1;
    }
    if (until !== undefined && !TAG_CLOSE.test(this.source.slice(this.at))) {
      this.fail(`<${until}> is not closed`);
    }
    flush();
    return out;
  }

  private argument(inPlural: boolean): MessageNode {
    this.at += 1; // {
    const end = this.source.indexOf('}', this.at);
    const comma = this.source.indexOf(',', this.at);
    if (end === -1) this.fail('an unclosed {');
    if (comma === -1 || comma > end) {
      const name = this.source.slice(this.at, end).trim();
      if (!NAME.test(name)) this.fail(`"${name}" is not a value name`);
      this.at = end + 1;
      return { kind: 'arg', name };
    }
    const name = this.source.slice(this.at, comma).trim();
    if (!NAME.test(name)) this.fail(`"${name}" is not a value name`);
    const typeEnd = this.source.indexOf(',', comma + 1);
    if (typeEnd === -1) this.fail('a plural or select without options');
    const type = this.source.slice(comma + 1, typeEnd).trim();
    if (type !== 'plural' && type !== 'select') this.fail(`"${type}" is not plural or select`);
    this.at = typeEnd + 1;
    const options: Record<string, MessageNode[]> = {};
    for (;;) {
      while (/\s/.test(this.source[this.at] ?? '')) this.at += 1;
      if (this.source[this.at] === '}') {
        this.at += 1;
        break;
      }
      const open = this.source.indexOf('{', this.at);
      if (open === -1) this.fail('an option without a branch');
      const key = this.source.slice(this.at, open).trim();
      if (!/^(=\d+|[A-Za-z0-9_-]+)$/.test(key)) this.fail(`"${key}" is not an option`);
      this.at = open + 1;
      options[key] = this.nodes(inPlural || type === 'plural');
      if (this.source[this.at] !== '}') this.fail('an unclosed branch');
      this.at += 1;
    }
    if (!options['other']) this.fail(`{${name}, ${type}} has no "other"`);
    return { kind: type, name, options };
  }
}

/**
 * How many parsed messages are kept, the least recently used dropped first (R3-11 I18N-2): a
 * process formats its catalogues' messages over and over, but core-api also parses every message
 * of each pack staff check or import, so an unbounded cache would grow with every pack sent.
 */
export const MAX_PARSED_MESSAGES = 5_000;
/** A longer text is parsed each time and not kept (catalogue messages are far shorter). */
export const MAX_CACHED_MESSAGE_LENGTH = 1_000;

/** Parsed messages by text; a Map iterates in insertion order, so the first key is the oldest. */
const parsed = new Map<string, MessageNode[]>();

/** The message's parts, parsed once per text while it is used. Throws on a malformed message. */
export function parseMessage(source: string): MessageNode[] {
  const held = parsed.get(source);
  if (held) {
    // Used again: the most recent now.
    parsed.delete(source);
    parsed.set(source, held);
    return held;
  }
  const parser = new Parser(source);
  const nodes = parser.nodes(false);
  if (!parser.finished) parser.fail('an unmatched }');
  if (source.length <= MAX_CACHED_MESSAGE_LENGTH) {
    parsed.set(source, nodes);
    if (parsed.size > MAX_PARSED_MESSAGES) {
      const oldest = parsed.keys().next();
      if (!oldest.done) parsed.delete(oldest.value);
    }
  }
  return nodes;
}

const pluralRules = new Map<string, Intl.PluralRules>();
/** The plural category of `count` in `locale` (`one`, `other`, …). */
export function pluralCategory(locale: string, count: number): string {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

/** Every value name, plural, select and tag a message uses (the catalogue check compares them). */
export function messageShape(source: string): string[] {
  const names = new Set<string>();
  const walk = (nodes: MessageNode[]) => {
    for (const node of nodes) {
      if (typeof node === 'string' || node.kind === 'hash') continue;
      if (node.kind === 'arg') names.add(`{${node.name}}`);
      else if (node.kind === 'tag') {
        names.add(`<${node.name}>`);
        walk(node.children);
      } else {
        names.add(`{${node.name}, ${node.kind}}`);
        for (const branch of Object.values(node.options)) walk(branch);
      }
    }
  };
  walk(parseMessage(source));
  return [...names].sort();
}

/** A plural's or select's option keys, by its value name (`{n: {kind: 'plural', options}}`). */
export type MessageOptions = Record<string, { kind: 'plural' | 'select'; options: string[] }>;

/**
 * Every plural and select a message has, with its option keys sorted: a translation keeps the
 * English selects' options exactly and uses its own language's plural categories.
 */
export function messageOptions(source: string): MessageOptions {
  const found: MessageOptions = {};
  const walk = (nodes: MessageNode[]) => {
    for (const node of nodes) {
      if (typeof node === 'string' || node.kind === 'hash' || node.kind === 'arg') continue;
      if (node.kind === 'tag') {
        walk(node.children);
        continue;
      }
      const options = new Set([...(found[node.name]?.options ?? []), ...Object.keys(node.options)]);
      found[node.name] = { kind: node.kind, options: [...options].sort() };
      for (const branch of Object.values(node.options)) walk(branch);
    }
  };
  walk(parseMessage(source));
  return found;
}

/**
 * Formats a message into parts: strings, and whatever `render` returns for values and tags that
 * are not plain text. `render` is given a value or a tag's rendered children.
 */
export function formatParts<T>(
  locale: string,
  source: string,
  values: Readonly<Record<string, unknown>>,
  render: {
    value: (name: string, value: unknown) => string | T;
    tag: (name: string, children: (string | T)[]) => string | T;
  },
): (string | T)[] {
  const out: (string | T)[] = [];
  const push = (part: string | T) => {
    const last = out[out.length - 1];
    if (typeof part === 'string' && typeof last === 'string') out[out.length - 1] = last + part;
    else if (part !== '') out.push(part);
  };
  const walk = (nodes: MessageNode[], count: number | undefined, into: typeof push) => {
    for (const node of nodes) {
      if (typeof node === 'string') into(node);
      else if (node.kind === 'hash') into(count === undefined ? '#' : String(count));
      else if (node.kind === 'arg') into(render.value(node.name, values[node.name]));
      else if (node.kind === 'tag') {
        const inner: (string | T)[] = [];
        walk(node.children, count, (part) => {
          const last = inner[inner.length - 1];
          if (typeof part === 'string' && typeof last === 'string') {
            inner[inner.length - 1] = last + part;
          } else if (part !== '') inner.push(part);
        });
        into(render.tag(node.name, inner));
      } else {
        const value = values[node.name];
        if (node.kind === 'plural') {
          const n = typeof value === 'number' ? value : Number(value);
          const branch =
            node.options[`=${n}`] ??
            node.options[pluralCategory(locale, n)] ??
            (node.options['other'] as MessageNode[]);
          walk(branch, n, into);
        } else {
          const branch = node.options[String(value)] ?? (node.options['other'] as MessageNode[]);
          walk(branch, count, into);
        }
      }
    }
  };
  walk(parseMessage(source), undefined, push);
  return out;
}

/** Plain text: values as text (null and undefined as nothing), tags as their contents. */
export function formatMessage(
  locale: string,
  source: string,
  values: Readonly<Record<string, unknown>> = {},
): string {
  return formatParts<string>(locale, source, values, {
    value: (_name, value) => (value === null || value === undefined ? '' : String(value)),
    tag: (_name, children) => children.join(''),
  }).join('');
}
