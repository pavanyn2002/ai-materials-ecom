// RichTextEditor (ADR-0025 D5, Q10): Lexical's JSON goes to the form under `name`, and the
// options the site's editor has hold for typed, stored and pasted text alike.
import { $insertDataTransferForRichText } from '@lexical/clipboard';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { $getRoot, FORMAT_TEXT_COMMAND, type LexicalEditor } from 'lexical';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowedFormat, RichTextEditor } from '../src/index';
import { cleanStoredState } from '../src/primitives/rich-text-state';

afterEach(cleanup);

interface SerializedNode {
  type: string;
  text?: string;
  format?: number | string;
  style?: string;
  children?: SerializedNode[];
}

const text = (value: string, format = 0) => ({
  type: 'text',
  version: 1,
  text: value,
  format,
  style: '',
  mode: 'normal',
  detail: 0,
});
const block = { version: 1, direction: null, format: '', indent: 0 };
const paragraph = (...children: object[]) => ({
  ...block,
  type: 'paragraph',
  textFormat: 0,
  textStyle: '',
  children,
});
const list = (...items: string[]) => ({
  ...block,
  type: 'list',
  listType: 'bullet',
  start: 1,
  tag: 'ul',
  children: items.map((item, index) => ({
    ...block,
    type: 'listitem',
    value: index + 1,
    children: [text(item)],
  })),
});
const stored = (...children: object[]) =>
  JSON.stringify({ root: { ...block, type: 'root', children } });

function editorOf(name: string): LexicalEditor {
  const root = screen.getByRole('textbox', { name }) as HTMLElement & {
    __lexicalEditor?: LexicalEditor;
  };
  if (!root.__lexicalEditor) throw new Error('no Lexical editor on the textbox');
  return root.__lexicalEditor;
}

function sent(form: HTMLFormElement, field: string): SerializedNode {
  const value = new FormData(form).get(field);
  if (typeof value !== 'string' || value === '') throw new Error(`nothing sent under ${field}`);
  return (JSON.parse(value) as { root: SerializedNode }).root;
}

function nodes(root: SerializedNode): SerializedNode[] {
  return [root, ...(root.children ?? []).flatMap(nodes)];
}

const update = (editor: LexicalEditor, fn: () => void) =>
  act(() => editor.update(fn, { discrete: true }));

describe('RichTextEditor', () => {
  it('names its textbox by the label and sends the stored state under its name', () => {
    const { container } = render(
      <form>
        <RichTextEditor
          label="Scope of work"
          name="scope"
          description="Visible to the vendor."
          defaultValue={stored(paragraph(text('Retile the '), text('kitchen', 1)), list('One'))}
        />
      </form>,
    );
    const box = screen.getByRole('textbox', { name: 'Scope of work' });
    expect(box.getAttribute('aria-multiline')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBeTruthy();
    expect(box.textContent).toContain('Retile the kitchen');
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    for (const name of ['Bold', 'Italic', 'Underline', 'Bulleted list', 'Numbered list']) {
      expect(within(toolbar).getByRole('button', { name })).toBeTruthy();
    }
    const root = sent(container.querySelector('form')!, 'scope');
    expect(nodes(root).some((node) => node.type === 'list')).toBe(true);
    expect(nodes(root).find((node) => node.text === 'kitchen')?.format).toBe(1);
  });

  it('keeps bold only: stored italics are dropped and the italic command is refused', () => {
    const { container } = render(
      <form>
        <RichTextEditor
          label="Description"
          name="description"
          formatting="bold"
          defaultValue={stored(paragraph(text('Paint ', 1), text('both walls', 2 | 8)))}
        />
      </form>,
    );
    const toolbar = screen.getByRole('toolbar');
    expect(within(toolbar).queryByRole('button', { name: 'Italic' })).toBeNull();
    expect(within(toolbar).getByRole('button', { name: 'Bold' })).toBeTruthy();
    const formats = nodes(sent(container.querySelector('form')!, 'description'))
      .filter((node) => node.type === 'text')
      .map((node) => node.format);
    expect(formats).toEqual([1, 0]);
    expect(editorOf('Description').dispatchCommand(FORMAT_TEXT_COMMAND, 'italic')).toBe(true);
  });

  it('with lists off, turns a stored list into paragraphs and offers no list buttons', () => {
    const { container } = render(
      <form>
        <RichTextEditor
          label="Notes"
          name="notes"
          lists={false}
          defaultValue={stored(paragraph(text('Steps:')), list('Remove tiles', 'Level screed'))}
        />
      </form>,
    );
    expect(screen.queryByRole('button', { name: 'Bulleted list' })).toBeNull();
    const root = sent(container.querySelector('form')!, 'notes');
    expect(root.children?.map((node) => node.type)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
    ]);
    expect(screen.getByRole('textbox', { name: 'Notes' }).textContent).toContain('Level screed');
  });

  it('cleans a paste: no styles, images, links or lists; only the allowed formats', () => {
    const onChange = vi.fn();
    const { container } = render(
      <form>
        <RichTextEditor
          label="Description"
          name="description"
          lists={false}
          formatting="bold"
          onChange={onChange}
        />
      </form>,
    );
    const editor = editorOf('Description');
    const html =
      '<p><span style="font-family: Comic Sans MS; color: red; font-size: 30px">Waterproof</span> ' +
      '<b>the</b> <i>terrace</i> <img src="https://example.com/x.png" alt="x"> ' +
      '<a href="javascript:alert(1)">now</a></p><ul><li>first coat</li><li>second coat</li></ul>';
    const clipboard = {
      types: ['text/html', 'text/plain'],
      getData: (type: string) => (type === 'text/html' ? html : ''),
    } as unknown as DataTransfer;
    update(editor, () => {
      const selection = $getRoot().selectEnd();
      $insertDataTransferForRichText(clipboard, selection, editor);
    });

    const all = nodes(sent(container.querySelector('form')!, 'description'));
    expect(all.some((node) => node.type === 'list' || node.type === 'listitem')).toBe(false);
    expect(all.some((node) => node.type === 'link' || node.type === 'image')).toBe(false);
    const texts = all.filter((node) => node.type === 'text');
    expect(texts.every((node) => node.style === '')).toBe(true);
    expect(texts.every((node) => ((node.format as number) & ~1) === 0)).toBe(true);
    const plain = texts.map((node) => node.text).join('');
    expect(plain).toContain('Waterproof');
    expect(plain).toContain('terrace');
    expect(plain).toContain('second coat');
    expect(JSON.stringify(all)).not.toContain('javascript:');
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.lastCall?.[1]).toContain('Waterproof');
  });

  it('bolds the selected words from the toolbar', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <form>
        <RichTextEditor
          label="Scope"
          name="scope"
          defaultValue={stored(paragraph(text('Grout the joints')))}
        />
      </form>,
    );
    const editor = editorOf('Scope');
    update(editor, () => {
      const node = $getRoot().getAllTextNodes()[0];
      node?.select(0, 'Grout'.length);
    });
    await user.click(screen.getByRole('button', { name: 'Bold' }));
    const bold = nodes(sent(container.querySelector('form')!, 'scope')).find(
      (node) => node.text === 'Grout',
    );
    expect(bold?.format).toBe(1);
  });

  it('starts empty from a value it cannot read, and the form keeps the value', () => {
    const { container } = render(
      <form>
        <RichTextEditor label="Notes" name="notes" defaultValue="<p>old html</p>" />
      </form>,
    );
    expect(screen.getByRole('textbox', { name: 'Notes' }).textContent).toBe('');
    expect(new FormData(container.querySelector('form')!).get('notes')).toBe('<p>old html</p>');
  });

  it('is read-only and its toolbar disabled when disabled', () => {
    render(<RichTextEditor label="Notes" isDisabled errorMessage="Required." />);
    const box = screen.getByRole('textbox', { name: 'Notes' });
    expect(box.getAttribute('contenteditable')).toBe('false');
    expect(box.getAttribute('aria-readonly')).toBe('true');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('button', { name: 'Bold' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Required.')).toBeTruthy();
  });

  it('keeps only the allowed format bits', () => {
    expect(allowedFormat(1 | 2 | 8 | 16, 'bold')).toBe(1);
    expect(allowedFormat(1 | 2 | 4 | 8 | 16, 'basic')).toBe(1 | 2 | 8);
  });
});

describe('cleanStoredState', () => {
  const options = { formatting: 'bold', lists: false } as const;

  it('refuses what is not a Lexical state', () => {
    expect(cleanStoredState('<p>old html</p>', options)).toBeNull();
    expect(cleanStoredState('[]', options)).toBeNull();
    expect(cleanStoredState('{"root":{"type":"paragraph"}}', options)).toBeNull();
  });

  it('flattens nested lists in reading order and drops styles and formats', () => {
    const nested = {
      ...list('Outer'),
      children: [
        {
          ...block,
          type: 'listitem',
          value: 1,
          children: [{ ...text('Outer', 2), style: 'color: red' }, list('Inner one', 'Inner two')],
        },
      ],
    };
    const cleaned = cleanStoredState(stored(nested), options);
    const root = (JSON.parse(cleaned ?? 'null') as { root: SerializedNode }).root;
    expect(root.children?.map((node) => node.type)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
    ]);
    const texts = nodes(root).filter((node) => node.type === 'text');
    expect(texts.map((node) => node.text)).toEqual(['Outer', 'Inner one', 'Inner two']);
    expect(texts.every((node) => node.format === 0 && node.style === '')).toBe(true);
  });

  it('keeps only known nodes and fields: a link or heading keeps its text, nothing else', () => {
    const hostile = stored(
      { ...block, type: 'heading', tag: 'h1', children: [text('Title')] },
      paragraph({
        type: 'link',
        url: 'javascript:alert(1)',
        children: [{ ...text('click'), onclick: 'x' }],
      }),
      { type: 'image', src: 'https://example.com/x.png' },
      text('loose'),
    );
    const cleaned = cleanStoredState(hostile, { formatting: 'basic', lists: true }) ?? '';
    expect(cleaned).not.toContain('javascript:');
    expect(cleaned).not.toContain('onclick');
    expect(cleaned).not.toContain('example.com');
    const root = (JSON.parse(cleaned) as { root: SerializedNode }).root;
    expect(root.children?.map((node) => node.type)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
    ]);
    expect(
      nodes(root)
        .filter((node) => node.type === 'text')
        .map((node) => node.text),
    ).toEqual(['Title', 'click', 'loose']);
  });

  it('refuses a state too deeply nested or too large, without throwing', () => {
    // Written as text: JSON.stringify of a 5,000-deep object overflows the test's own stack.
    const levels = 5000;
    const opening = '{"type":"link","children":['.repeat(levels);
    const deep = opening + JSON.stringify(text('x')) + ']}'.repeat(levels);
    const deepState = stored(paragraph({ type: 'placeholder' })).replace(
      '{"type":"placeholder"}',
      deep,
    );
    expect(deepState.length).toBeGreaterThan(levels * 20);
    expect(cleanStoredState(deepState, options)).toBeNull();
    const large = stored(paragraph(text('a'.repeat(300 * 1024))));
    expect(cleanStoredState(large, options)).toBeNull();
  });

  it('gives an empty root its empty paragraph', () => {
    const cleaned = cleanStoredState(stored(), options) ?? '';
    const root = (JSON.parse(cleaned) as { root: SerializedNode }).root;
    expect(root.children?.map((node) => node.type)).toEqual(['paragraph']);
  });

  it('keeps lists and the basic formats when they are allowed', () => {
    const cleaned = cleanStoredState(stored(paragraph(text('a', 1 | 2 | 16)), list('b')), {
      formatting: 'basic',
      lists: true,
    });
    const all = nodes((JSON.parse(cleaned ?? 'null') as { root: SerializedNode }).root);
    expect(all.find((node) => node.text === 'a')?.format).toBe(1 | 2);
    expect(all.some((node) => node.type === 'list')).toBe(true);
  });
});
