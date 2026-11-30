// Document templates on the register (docs/design/adaptability.md §6.4, D-ADAPT-12, R3-30): the
// `document_template` kind, one item per document kind, scope and language (key
// `<kind>:<scope>:<lang>`), its body the template's HTML. The document kinds are declared in code
// by the modules that print them (Payments' invoices through `@platform/templating/documents`,
// the toolkit's quote, Commerce's trade statement) and listed in app.ts. A draft is checked
// against its kind's variables, the HTML allow-list, the CSS sanitiser and, for statutory kinds,
// the locked blocks' text in sample renders (`TEMPLATE_STATUTORY_MISSING`); the same checks run at
// activation and at boot (A5: a release that drops a variable disables the template, and the
// shipped one applies). Statutory kinds and state-scoped templates take two people (D-ADAPT-3).
import { LOCALES } from '@platform/contracts/locales';
import { AppError } from '@platform/kernel';
import {
  MAX_TEMPLATE_CHARS,
  pickTemplate,
  SCOPE_PATTERN,
  templateKey,
  templateProblems,
  type DocumentKind,
  type TemplateItem,
  type TemplateScope,
} from '@platform/templating/documents';
import { z } from 'zod';
import { defineItemKind, type ItemKind } from './kinds';
import type { ItemRef } from './resolve';
import type { CustomiseReader } from './service';

/** A document kind's name: `invoice.platform`, `toolkit.quote`. */
export const DOCUMENT_KIND_PATTERN = /^[a-z][a-z0-9_.]{1,39}$/;

export const DocumentTemplateBody = z
  .object({
    /** Which document it prints. */
    documentKind: z.string().regex(DOCUMENT_KIND_PATTERN),
    /** `default`, or one registration's state (`state:29`). */
    scope: z.string().regex(SCOPE_PATTERN),
    /** The language it is written in. */
    language: z.string().regex(/^[a-z]{2,3}$/),
    /** The kind's variable set it was written for. */
    variableSet: z.number().int().min(1).max(1000),
    /** Logic-less HTML (`@platform/templating/documents`). */
    html: z.string().min(1).max(MAX_TEMPLATE_CHARS),
  })
  .strict();
export type DocumentTemplateBody = z.output<typeof DocumentTemplateBody>;

export type DocumentTemplateKind = ItemKind<typeof DocumentTemplateBody>;

/** Duplicate or badly named document kinds: a wiring mistake, refused at boot. */
export function documentKindProblems(documents: readonly DocumentKind[]): string[] {
  const seen = new Set<string>();
  return documents.flatMap((d) => {
    const problems: string[] = [];
    if (!DOCUMENT_KIND_PATTERN.test(d.kind)) problems.push(`${d.kind}: not a document kind name`);
    if (seen.has(d.kind)) problems.push(`${d.kind}: declared twice`);
    seen.add(d.kind);
    return problems;
  });
}

/**
 * The `document_template` kind over the document kinds this release prints, in the languages it
 * speaks (`LOCALES`; R3-34's runtime languages extend this list when they land).
 */
export function documentTemplateKind(
  documents: readonly DocumentKind[],
  languages: readonly string[] = LOCALES,
): DocumentTemplateKind {
  const problems = documentKindProblems(documents);
  if (problems.length > 0) throw new Error(`Document kinds: ${problems.join('; ')}`);
  const byKind = new Map(documents.map((d) => [d.kind, d]));
  return defineItemKind({
    kind: 'document_template',
    label: 'Document template',
    help: 'How a document prints: its HTML and styles around the statutory blocks, per document, scope and language.',
    schema: DocumentTemplateBody,
    permission: 'customise:manage',
    keyPattern: /^[a-z][a-z0-9_.]{1,39}:(default|state:\d{2}):[a-z]{2,3}$/,
    keyOf: (body) => templateKey(body.documentKind, body.scope as TemplateScope, body.language),
    // D-ADAPT-3: statutory documents and any state's template need a second person; an unknown
    // kind is treated as statutory (validate refuses it anyway).
    twoPerson: (body) =>
      byKind.get(body.documentKind)?.statutory !== false || body.scope !== 'default',
    validate(body) {
      const document = byKind.get(body.documentKind);
      if (!document) return [`${body.documentKind} is not a document this release prints`];
      if (!languages.includes(body.language)) {
        return [`${body.language} is not a language of this release`];
      }
      if (body.variableSet > document.version) {
        return [
          `it was written for ${body.documentKind}'s variables v${body.variableSet}; this release has v${document.version}`,
        ];
      }
      return templateProblems(document, body.html);
    },
  });
}

/** What a module that prints a document reads (A3). */
export interface DocumentTemplates {
  /**
   * The template in force at `at` for a document of `kind` (its registration's state before the
   * default scope, its language before English); null: the shipped template applies.
   */
  pick(
    kind: string,
    where: { state?: string | null | undefined; language?: string | undefined },
    at?: Date,
  ): TemplateItem<ItemRef> | null;
  /** The revision a document was printed with, whatever is in force now (A3). */
  pinned(ref: ItemRef): TemplateItem<ItemRef> | null;
}

const itemOf = (item: {
  kind: string;
  key: string;
  itemId: string;
  revision: number;
  body: DocumentTemplateBody;
}): TemplateItem<ItemRef> => ({
  key: item.key,
  html: item.body.html,
  ref: { kind: item.kind, key: item.key, itemId: item.itemId, revision: item.revision },
});

export function createDocumentTemplates(
  reader: Pick<CustomiseReader, 'active' | 'pinned'>,
  kind: DocumentTemplateKind,
): DocumentTemplates {
  return {
    pick(documentKind, where, at) {
      let items: TemplateItem<ItemRef>[];
      try {
        items = reader.active(kind, at).map(itemOf);
      } catch (error) {
        // A register without the kind (a test's, or one a release behind): the shipped template.
        if (error instanceof AppError && error.code === 'ITEM_INVALID') return null;
        throw error;
      }
      return pickTemplate(items, documentKind, where);
    },
    pinned(ref) {
      const item = reader.pinned(kind, ref);
      return item ? itemOf(item) : null;
    },
  };
}
