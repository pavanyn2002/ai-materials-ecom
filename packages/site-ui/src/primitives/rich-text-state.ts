// The RichTextEditor's rules applied to a stored Lexical state before it is loaded (ADR-0025 D5):
// the same cleaning its transforms apply to typed and pasted text, so a state saved under other
// options (or by another editor) reads back clean, and the form sends the cleaned state.
//
// The state is rebuilt from an allow-list (root, paragraph, text, line break, tab, list, list
// item): any other node keeps only its text, and only known fields are copied. This keeps the
// editor from refusing a state it cannot read; it is not a security boundary. The server treats
// the JSON it receives as hostile and validates it the same way before making HTML.

/** Which inline formats the editor keeps: `bold` drops every other format, typed or pasted. */
export type RichTextFormatting = 'bold' | 'basic';

/** Lexical's text format bits (lexical's IS_BOLD, IS_ITALIC, IS_UNDERLINE). */
const BOLD = 1;
const ITALIC = 2;
const UNDERLINE = 8;

const ALLOWED_FORMATS: Record<RichTextFormatting, number> = {
  bold: BOLD,
  basic: BOLD | ITALIC | UNDERLINE,
};

/** Larger stored states are not loaded (the form keeps them unchanged). */
export const MAX_STATE_LENGTH = 256 * 1024;
/** Deeper nesting than this is not a state this editor wrote. */
const MAX_DEPTH = 32;

/** A text format bit set with only the allowed formats left. */
export function allowedFormat(format: number, formatting: RichTextFormatting): number {
  return format & ALLOWED_FORMATS[formatting];
}

export interface CleaningOptions {
  formatting: RichTextFormatting;
  lists: boolean;
}

interface SerializedNode {
  type?: unknown;
  children?: unknown;
  [key: string]: unknown;
}

class TooDeep extends Error {}

const isNode = (value: unknown): value is SerializedNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const childrenOf = (node: SerializedNode): SerializedNode[] =>
  Array.isArray(node.children) ? node.children.filter(isNode) : [];

const directionOf = (node: SerializedNode): 'ltr' | 'rtl' | null =>
  node.direction === 'ltr' || node.direction === 'rtl' ? node.direction : null;

const blockOf = (type: string, node: SerializedNode, children: SerializedNode[]) => ({
  type,
  version: 1,
  direction: directionOf(node),
  format: '',
  indent: 0,
  children,
});

const paragraphOf = (children: SerializedNode[]): SerializedNode => ({
  ...blockOf('paragraph', {}, children),
  textFormat: 0,
  textStyle: '',
});

const INLINE_TYPES = new Set(['text', 'linebreak', 'tab']);
const isInline = (node: SerializedNode) => INLINE_TYPES.has(String(node.type));

/** The node's inline content: text, line breaks and tabs; any other node keeps its text only. */
function cleanInline(
  node: SerializedNode,
  options: CleaningOptions,
  depth: number,
): SerializedNode[] {
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (node.type === 'linebreak') return [{ type: 'linebreak', version: 1 }];
  if (node.type === 'text' || node.type === 'tab') {
    if (typeof node.text !== 'string') return [];
    return [
      {
        type: node.type,
        version: 1,
        text: node.text,
        format: allowedFormat(
          typeof node.format === 'number' ? node.format : 0,
          options.formatting,
        ),
        style: '',
        mode: node.mode === 'token' || node.mode === 'segmented' ? node.mode : 'normal',
        detail: typeof node.detail === 'number' ? node.detail : 0,
      },
    ];
  }
  return childrenOf(node).flatMap((child) => cleanInline(child, options, depth + 1));
}

function cleanList(list: SerializedNode, options: CleaningOptions, depth: number): SerializedNode {
  if (depth > MAX_DEPTH) throw new TooDeep();
  const numbered = list.listType === 'number';
  const items = childrenOf(list)
    .filter((item) => item.type === 'listitem')
    .map((item, index) => ({
      ...blockOf(
        'listitem',
        item,
        childrenOf(item).flatMap((child) =>
          child.type === 'list'
            ? [cleanList(child, options, depth + 2)]
            : cleanInline(child, options, depth + 2),
        ),
      ),
      value: index + 1,
    }));
  return {
    ...blockOf('list', list, items),
    listType: numbered ? 'number' : 'bullet',
    start: typeof list.start === 'number' && list.start >= 1 ? Math.floor(list.start) : 1,
    tag: numbered ? 'ol' : 'ul',
  };
}

/** A list's items as paragraphs, nested lists flattened in reading order. */
function listToParagraphs(list: SerializedNode, options: CleaningOptions, depth: number) {
  if (depth > MAX_DEPTH) throw new TooDeep();
  return childrenOf(list)
    .filter((item) => item.type === 'listitem')
    .flatMap((item) => {
      const out: SerializedNode[] = [];
      let inline: SerializedNode[] = [];
      for (const child of childrenOf(item)) {
        if (child.type === 'list') {
          if (inline.length > 0) out.push(paragraphOf(inline));
          inline = [];
          out.push(...listToParagraphs(child, options, depth + 2));
        } else {
          inline.push(...cleanInline(child, options, depth + 2));
        }
      }
      if (inline.length > 0) out.push(paragraphOf(inline));
      return out;
    });
}

/** The root's blocks: paragraphs and lists; any other block becomes a paragraph of its text. */
function cleanBlocks(root: SerializedNode, options: CleaningOptions): SerializedNode[] {
  const blocks: SerializedNode[] = [];
  let loose: SerializedNode[] = [];
  const flush = () => {
    if (loose.length > 0) blocks.push(paragraphOf(loose));
    loose = [];
  };
  for (const child of childrenOf(root)) {
    if (isInline(child)) {
      loose.push(...cleanInline(child, options, 1));
      continue;
    }
    flush();
    if (child.type === 'list') {
      if (options.lists) blocks.push(cleanList(child, options, 1));
      else blocks.push(...listToParagraphs(child, options, 1));
    } else {
      const inline = cleanInline(child, options, 1);
      if (inline.length > 0 || child.type === 'paragraph') {
        blocks.push({ ...paragraphOf(inline), direction: directionOf(child) });
      }
    }
  }
  flush();
  // Lexical's empty state is one empty paragraph.
  return blocks.length > 0 ? blocks : [paragraphOf([])];
}

/**
 * The stored state rebuilt and cleaned for these options, or null when it is not a Lexical state
 * this editor can load (not JSON, no root, too large or too deeply nested).
 */
export function cleanStoredState(json: string, options: CleaningOptions): string | null {
  if (json.length > MAX_STATE_LENGTH) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!isNode(parsed) || !isNode(parsed.root) || parsed.root.type !== 'root') return null;
    const root = blockOf('root', parsed.root, cleanBlocks(parsed.root, options));
    return JSON.stringify({ root });
  } catch {
    // Not JSON, or nested deeper than MAX_DEPTH: not loaded.
    return null;
  }
}
