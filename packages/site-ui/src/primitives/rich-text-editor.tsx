'use client';
// RichTextEditor (ADR-0025 D5, Q10): Lexical at the version Payload pins, with the options
// the site's editor has as props: lists on or off, bold only, and paste cleaning. The value is
// Lexical's JSON state, sent to the form under `name`; HTML is made server-side from that JSON and
// passed through the sanitiser, never taken from the browser.
import {
  $isListItemNode,
  $isListNode,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  ListItemNode,
  ListNode,
  REMOVE_LIST_COMMAND,
} from '@lexical/list';
import { LexicalComposer, type InitialConfigType } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  FORMAT_TEXT_COMMAND,
  IS_BOLD,
  IS_ITALIC,
  IS_UNDERLINE,
  SELECTION_CHANGE_COMMAND,
  TextNode,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
  type ParagraphNode,
  type TextFormatType,
} from 'lexical';
import { Bold, Italic, List, ListOrdered, Underline } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ToggleButton, Toolbar } from 'react-aria-components';
import { twMerge } from 'tailwind-merge';
import { control } from './field';
import {
  allowedFormat,
  cleanStoredState,
  type CleaningOptions,
  type RichTextFormatting,
} from './rich-text-state';
import { focusRing } from './utils';

export interface RichTextEditorLabels {
  toolbar: string;
  bold: string;
  italic: string;
  underline: string;
  bulletList: string;
  numberedList: string;
}

export interface RichTextEditorProps {
  label: ReactNode;
  description?: ReactNode;
  /** Shown, and the editor marked invalid, when set. */
  errorMessage?: string;
  /** The form field that receives Lexical's JSON state. */
  name?: string;
  /**
   * Lexical's JSON state to start from, as `name` sends it. A value that does not parse starts
   * the editor empty, and the form keeps sending it unchanged until the reader types.
   */
  defaultValue?: string;
  /** Lexical's JSON state and the plain text, on every change of content. */
  onChange?: (json: string, text: string) => void;
  placeholder?: string;
  /** Bulleted and numbered lists; off, a list (pasted or stored) becomes paragraphs. */
  lists?: boolean;
  formatting?: RichTextFormatting;
  isDisabled?: boolean;
  labels?: RichTextEditorLabels;
  className?: string;
}

const DEFAULT_LABELS: RichTextEditorLabels = {
  toolbar: 'Formatting',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  bulletList: 'Bulleted list',
  numberedList: 'Numbered list',
};

const FORMAT_BITS: Partial<Record<TextFormatType, number>> = {
  bold: IS_BOLD,
  italic: IS_ITALIC,
  underline: IS_UNDERLINE,
};

const THEME: InitialConfigType['theme'] = {
  paragraph: 'mb-2 last:mb-0',
  list: {
    ul: 'mb-2 list-disc ps-6',
    ol: 'mb-2 list-decimal ps-6',
    listitem: 'my-0.5',
    nested: { listitem: 'list-none' },
  },
  text: { bold: 'font-semibold', italic: 'italic', underline: 'underline' },
};

/** A list's items as paragraphs, nested lists flattened in reading order. */
function $listToParagraphs(list: ListNode): ParagraphNode[] {
  const paragraphs: ParagraphNode[] = [];
  for (const item of list.getChildren()) {
    if (!$isListItemNode(item)) continue;
    let inline: LexicalNode[] = [];
    const flush = () => {
      if (inline.length === 0) return;
      paragraphs.push($createParagraphNode().append(...inline));
      inline = [];
    };
    for (const child of item.getChildren()) {
      if ($isListNode(child)) {
        flush();
        paragraphs.push(...$listToParagraphs(child));
      } else {
        inline.push(child);
      }
    }
    flush();
  }
  return paragraphs;
}

/**
 * Paste cleaning, and the same rule for typed and stored text: inline styles (fonts, colours,
 * sizes) are dropped, only the allowed formats stay, and with lists off a list becomes
 * paragraphs. Images, links and headings are not registered nodes, so Lexical's import keeps only
 * their text.
 */
function CleaningPlugin({ formatting, lists }: { formatting: RichTextFormatting; lists: boolean }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const cleanText = (node: TextNode) => {
      const format = allowedFormat(node.getFormat(), formatting);
      if (format !== node.getFormat()) node.setFormat(format);
      if (node.getStyle() !== '') node.setStyle('');
    };
    const flattenList = (list: ListNode) => {
      if (!list.isAttached() || $isListItemNode(list.getParent())) return;
      for (const paragraph of $listToParagraphs(list)) list.insertBefore(paragraph);
      list.remove();
    };
    // The starting state is cleaned before it is loaded (cleanStoredState).
    const offs = [
      editor.registerNodeTransform(TextNode, cleanText),
      editor.registerCommand<TextFormatType>(
        FORMAT_TEXT_COMMAND,
        (type) => {
          const bit = FORMAT_BITS[type] ?? 0;
          return allowedFormat(bit, formatting) !== bit || bit === 0;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    ];
    if (!lists) offs.push(editor.registerNodeTransform(ListNode, flattenList));
    return () => offs.forEach((off) => off());
  }, [editor, formatting, lists]);
  return null;
}

interface ActiveState {
  formats: ReadonlySet<TextFormatType>;
  list: 'bullet' | 'number' | null;
}

const NOTHING_ACTIVE: ActiveState = { formats: new Set(), list: null };

function $readActive(): ActiveState {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return NOTHING_ACTIVE;
  const formats = new Set<TextFormatType>(
    (['bold', 'italic', 'underline'] as const).filter((type) => selection.hasFormat(type)),
  );
  const top = selection.anchor.getNode().getTopLevelElement();
  const list = $isListNode(top) ? (top.getListType() === 'number' ? 'number' : 'bullet') : null;
  return { formats, list };
}

const toolButton = twMerge(
  'flex size-8 items-center justify-center rounded-control text-ink-muted',
  'data-hovered:bg-surface-sunken data-hovered:text-ink data-selected:bg-surface-sunken data-selected:text-brand',
  'data-disabled:opacity-40',
  focusRing,
);

interface ToolbarPluginProps {
  lists: boolean;
  formatting: RichTextFormatting;
  isDisabled: boolean;
  labels: RichTextEditorLabels;
}

function ToolbarPlugin({ lists, formatting, isDisabled, labels }: ToolbarPluginProps) {
  const [editor] = useLexicalComposerContext();
  const [active, setActive] = useState<ActiveState>(NOTHING_ACTIVE);
  useEffect(() => {
    const refresh = () => editor.getEditorState().read(() => setActive($readActive()));
    const offUpdate = editor.registerUpdateListener(refresh);
    const offSelection = editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      () => {
        refresh();
        return false;
      },
      COMMAND_PRIORITY_CRITICAL,
    );
    return () => {
      offUpdate();
      offSelection();
    };
  }, [editor]);

  const formats: Array<{ type: TextFormatType; label: string; icon: ReactNode }> = [
    { type: 'bold', label: labels.bold, icon: <Bold aria-hidden className="size-4" /> },
  ];
  if (formatting === 'basic') {
    formats.push(
      { type: 'italic', label: labels.italic, icon: <Italic aria-hidden className="size-4" /> },
      {
        type: 'underline',
        label: labels.underline,
        icon: <Underline aria-hidden className="size-4" />,
      },
    );
  }

  const toggleList = (kind: 'bullet' | 'number') => {
    if (active.list === kind) editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
    else if (kind === 'bullet') editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined);
    else editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined);
  };

  return (
    <Toolbar
      aria-label={labels.toolbar}
      className="border-border flex flex-wrap gap-1 border-b p-1"
    >
      {formats.map(({ type, label, icon }) => (
        <ToggleButton
          key={type}
          aria-label={label}
          isDisabled={isDisabled}
          isSelected={active.formats.has(type)}
          onChange={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, type)}
          className={toolButton}
        >
          {icon}
        </ToggleButton>
      ))}
      {lists ? (
        <>
          <ToggleButton
            aria-label={labels.bulletList}
            isDisabled={isDisabled}
            isSelected={active.list === 'bullet'}
            onChange={() => toggleList('bullet')}
            className={toolButton}
          >
            <List aria-hidden className="size-4" />
          </ToggleButton>
          <ToggleButton
            aria-label={labels.numberedList}
            isDisabled={isDisabled}
            isSelected={active.list === 'number'}
            onChange={() => toggleList('number')}
            className={toolButton}
          >
            <ListOrdered aria-hidden className="size-4" />
          </ToggleButton>
        </>
      ) : null}
    </Toolbar>
  );
}

function EditablePlugin({ isDisabled }: { isDisabled: boolean }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => editor.setEditable(!isDisabled), [editor, isDisabled]);
  return null;
}

/**
 * The stored state, cleaned for the editor's options, and what the form sends before the reader
 * edits. A value that is not a state this editor can read starts it empty and is sent unchanged.
 */
function startingState(
  json: string | undefined,
  options: CleaningOptions,
): { editorState: InitialConfigType['editorState']; sent: string } {
  if (!json) return { editorState: undefined, sent: '' };
  const cleaned = cleanStoredState(json, options);
  if (cleaned === null) return { editorState: undefined, sent: json };
  return {
    editorState: (editor: LexicalEditor) => {
      try {
        editor.setEditorState(editor.parseEditorState(cleaned));
      } catch {
        // Lexical refused it (an unknown node type): the editor starts empty, as above.
      }
    },
    sent: cleaned,
  };
}

export function RichTextEditor({
  label,
  description,
  errorMessage,
  name,
  defaultValue,
  onChange,
  placeholder,
  lists = true,
  formatting = 'basic',
  isDisabled = false,
  labels = DEFAULT_LABELS,
  className,
}: RichTextEditorProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = errorMessage ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined;
  // Read once, as Lexical reads its starting state once.
  const [start] = useState(() => startingState(defaultValue, { formatting, lists }));
  const [json, setJson] = useState(start.sent);

  const initialConfig: InitialConfigType = {
    namespace: 'site-rich-text',
    // List nodes are always known, so a stored or pasted list can be read and, lists off,
    // turned into paragraphs.
    nodes: [ListNode, ListItemNode],
    theme: THEME,
    editable: !isDisabled,
    editorState: start.editorState,
    onError: (error: Error) => {
      throw error;
    },
  };

  const handleChange = (state: EditorState) => {
    const next = JSON.stringify(state.toJSON());
    setJson(next);
    onChange?.(
      next,
      state.read(() => $getRoot().getTextContent()),
    );
  };

  const editableProps = {
    ariaLabelledBy: labelId,
    ariaDescribedBy: describedBy,
    ariaInvalid: errorMessage ? true : undefined,
    ariaMultiline: true,
    className: 'min-h-24 px-3 py-2 outline-none',
  };
  const editable = placeholder ? (
    <ContentEditable
      {...editableProps}
      aria-placeholder={placeholder}
      placeholder={
        <div className="text-ink-subtle pointer-events-none absolute start-3 top-2 select-none">
          {placeholder}
        </div>
      }
    />
  ) : (
    <ContentEditable {...editableProps} />
  );

  return (
    <div data-ds className={twMerge('flex flex-col gap-1.5', className)}>
      <span id={labelId} className="text-ink text-sm font-medium">
        {label}
      </span>
      <LexicalComposer initialConfig={initialConfig}>
        <div
          data-invalid={errorMessage ? true : undefined}
          data-disabled={isDisabled || undefined}
          // The control's box; its data-invalid and data-disabled looks apply to this div too.
          className={twMerge(
            control,
            'focus-within:border-focus has-[[contenteditable]:focus-visible]:ring-focus-ring p-0 has-[[contenteditable]:focus-visible]:ring-3',
          )}
        >
          <ToolbarPlugin
            lists={lists}
            formatting={formatting}
            isDisabled={isDisabled}
            labels={labels}
          />
          <div className="relative">
            <RichTextPlugin contentEditable={editable} ErrorBoundary={LexicalErrorBoundary} />
          </div>
          <HistoryPlugin />
          {lists ? <ListPlugin /> : null}
          <CleaningPlugin formatting={formatting} lists={lists} />
          <EditablePlugin isDisabled={isDisabled} />
          <OnChangePlugin ignoreSelectionChange onChange={handleChange} />
        </div>
      </LexicalComposer>
      {description ? (
        <span id={descriptionId} className="text-ink-muted text-sm">
          {description}
        </span>
      ) : null}
      {errorMessage ? (
        <span id={errorId} className="text-danger-fg text-sm">
          {errorMessage}
        </span>
      ) : null}
      {name ? <input type="hidden" name={name} value={json} /> : null}
    </div>
  );
}
