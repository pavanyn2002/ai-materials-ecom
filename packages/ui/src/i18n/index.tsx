// The apps' message layer (R3-02, docs/design/i18n.md §3): typed catalogues and a translator. An app
// keeps its catalogues (English source, Hindi and Kannada), decides the request's language, and
// asks for `t`. Pure: no context and no request, so the same translator works in server
// components, client components, server actions and tests.
//
// A translation pack (R3-34, adaptability.md §9) is an overlay: the pack's message for a key, else
// the shipped catalogue's, else the key itself. The catalogue passed is the language's own (Hindi,
// Kannada) or English for a language added at runtime, so a key the pack misses shows that
// catalogue's text, per key.
import { createElement, Fragment, isValidElement, type ReactNode } from 'react';
import { formatMessage, formatParts, parseMessage } from './format';

export {
  formatMessage,
  messageOptions,
  messageShape,
  parseMessage,
  pluralCategory,
} from './format';

/** A namespace's messages: key → ICU-lite text. */
export type Messages = Readonly<Record<string, string>>;

/** Values for plain text: numbers are shown as given (format money and dates before). */
export type MessageValues = Readonly<Record<string, string | number | null | undefined>>;

/** Values for rich text: also elements, and a function per tag that wraps its contents. */
export type RichValues = Readonly<
  Record<
    string,
    string | number | null | undefined | ReactNode | ((chunks: ReactNode) => ReactNode)
  >
>;

export interface Translator<K extends string> {
  /** The message as text. */
  (key: K, values?: MessageValues): string;
  /** The message with its tags rendered by `values[tag]` and elements as values. */
  rich(key: K, values?: RichValues): ReactNode;
  /** The language this translator speaks (a BCP 47 tag or a code). */
  readonly locale: string;
}

const asNode = (value: unknown): ReactNode => {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return value as ReactNode;
};

/** Rich parts as one node: a lone string stays a string, so text renders exactly as before. */
function toNode(parts: ReactNode[]): ReactNode {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return parts.map((part, index) => createElement(Fragment, { key: index }, part));
}

/** Whether a message parses (a pack's message is checked at import; this guards the page). */
const parses = (text: string): boolean => {
  try {
    parseMessage(text);
    return true;
  } catch {
    return false;
  }
};

/**
 * The messages a page reads for one namespace: the overlay's (a translation pack's) where it has
 * one that parses, else the catalogue's. For components that take their words as text
 * (`text={...}`). Without an overlay, the catalogue itself.
 */
export function overlaid<M extends Messages>(messages: M, overlay?: Messages | null): M {
  if (!overlay) return messages;
  const out: Record<string, string> = { ...messages };
  for (const key of Object.keys(messages)) {
    const own = Object.hasOwn(overlay, key) ? overlay[key] : undefined;
    if (typeof own === 'string' && own !== '' && parses(own)) out[key] = own;
  }
  return out as M;
}

/**
 * A translator over one namespace. `pluralLocale` is the language for plural rules (the code,
 * `hi`, or its tag). `overlay` is a translation pack's messages for the namespace: each of its
 * keys wins over the catalogue's, a key it lacks shows the catalogue's (per-key fallback). An
 * unknown key (impossible with typed catalogues) shows the key itself.
 */
export function createTranslator<M extends Messages>(
  pluralLocale: string,
  messages: M,
  overlay?: Messages | null,
): Translator<Extract<keyof M, string>> {
  const words: Messages = overlaid(messages, overlay);
  const source = (key: string): string => words[key] ?? key;
  const t = (key: string, values?: MessageValues): string =>
    formatMessage(pluralLocale, source(key), values ?? {});
  const rich = (key: string, values: RichValues = {}): ReactNode =>
    toNode(
      formatParts<ReactNode>(pluralLocale, source(key), values, {
        value: (_name, value) =>
          isValidElement(value) || Array.isArray(value)
            ? (value as ReactNode)
            : String(asNode(value)),
        tag: (name, children) => {
          const wrap = values[name];
          const inner = toNode(children);
          return typeof wrap === 'function'
            ? (wrap as (chunks: ReactNode) => ReactNode)(inner)
            : inner;
        },
      }),
    );
  return Object.assign(t, { rich, locale: pluralLocale }) as Translator<Extract<keyof M, string>>;
}
