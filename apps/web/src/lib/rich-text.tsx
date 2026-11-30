// Renders the CMS's rich text (Lexical JSON) as React elements. No HTML strings are injected,
// and links keep only safe schemes, so editor content cannot run script on the site. In the site's
// look (TF-UI-40): the elements stay bare, styled by their `data-ds` root's `PROSE_FLOW`.
import { createElement, Fragment, type ReactNode } from 'react';
import { PROSE_FLOW } from '../components/public/page-parts';

interface LexicalNode {
  type: string;
  children?: LexicalNode[];
  text?: string;
  format?: number | string;
  tag?: string;
  listType?: string;
  fields?: { url?: string; newTab?: boolean };
  url?: string;
  value?: { url?: string | null; alt?: string | null; width?: number; height?: number } | null;
}

const BOLD = 1;
const ITALIC = 2;
const STRIKE = 4;
const UNDERLINE = 8;
const CODE = 16;

/** Relative paths, http(s), mail and phone links; anything else (javascript:, data:) is dropped. */
export function safeHref(url: string | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  return /^(https?:|mailto:|tel:)/i.test(trimmed) ? trimmed : null;
}

function text(node: LexicalNode, key: number): ReactNode {
  const format = typeof node.format === 'number' ? node.format : 0;
  let out: ReactNode = node.text ?? '';
  if (format & CODE) out = <code>{out}</code>;
  if (format & BOLD) out = <strong>{out}</strong>;
  if (format & ITALIC) out = <em>{out}</em>;
  if (format & UNDERLINE) out = <u>{out}</u>;
  if (format & STRIKE) out = <s>{out}</s>;
  return <Fragment key={key}>{out}</Fragment>;
}

const HEADINGS = new Set(['h2', 'h3', 'h4']);

function node(n: LexicalNode, key: number): ReactNode {
  const children = (n.children ?? []).map(node);
  switch (n.type) {
    case 'text':
      return text(n, key);
    case 'linebreak':
      return <br key={key} />;
    case 'paragraph':
      return <p key={key}>{children}</p>;
    case 'heading':
      // The page title is the only h1; editors' headings start at h2.
      return createElement(HEADINGS.has(n.tag ?? '') ? (n.tag as string) : 'h2', { key }, children);
    case 'quote':
      return <blockquote key={key}>{children}</blockquote>;
    case 'list':
      return n.listType === 'number' ? (
        <ol key={key}>{children}</ol>
      ) : (
        <ul key={key}>{children}</ul>
      );
    case 'listitem':
      return <li key={key}>{children}</li>;
    case 'horizontalrule':
      return <hr key={key} />;
    case 'link':
    case 'autolink': {
      const href = safeHref(n.fields?.url ?? n.url);
      if (!href) return <Fragment key={key}>{children}</Fragment>;
      const external = n.fields?.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {};
      return (
        <a key={key} href={href} {...external}>
          {children}
        </a>
      );
    }
    case 'upload': {
      const src = safeHref(n.value?.url ?? undefined);
      return src ? (
        <img
          key={key}
          src={src}
          alt={n.value?.alt ?? ''}
          width={n.value?.width}
          height={n.value?.height}
          loading="lazy"
        />
      ) : null;
    }
    default:
      // Unknown blocks render their text, never their raw data.
      return children.length > 0 ? <Fragment key={key}>{children}</Fragment> : null;
  }
}

export function RichText({ value }: { value: unknown }) {
  const root = (value as { root?: LexicalNode } | null | undefined)?.root;
  if (!root?.children?.length) return null;
  return (
    <div data-ds className={PROSE_FLOW}>
      {root.children.map(node)}
    </div>
  );
}
