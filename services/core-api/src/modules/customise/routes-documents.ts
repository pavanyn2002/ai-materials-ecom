// What an author of a document template needs (docs/design/adaptability.md §6.4, R3-30): each
// document kind's variables, blocks, lists and partials (locked ones marked) and its shipped
// template to start from; and a preview: the checks a draft would meet and the HTML it prints
// over a sample. Drafts themselves go through the register's routes (`POST /admin/customise/
// items`, kind `document_template`).
import type { ZodApp } from '@platform/http';
import type { DocumentKind, Scope } from '@platform/templating/documents';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { templatePreview } from './document-preview';
import { DOCUMENT_KIND_PATTERN } from './document-templates';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
/** A preview renders every sample of the kind: at most 10 a minute a person (R3-11 TPL-1). */
const PREVIEW = { ...READ, rateLimit: { max: 10, timeWindow: '1 minute' } } as const;
const tags = ['customise'];

const LevelDto = z.object({
  scalars: z.array(z.string()),
  blocks: z.array(z.string()),
  partials: z.array(z.object({ name: z.string(), locked: z.boolean() })),
});

/** The document's own level, and each list's item level by its path (`lines.levies`). */
const VariablesDto = LevelDto.extend({
  lists: z.array(LevelDto.extend({ path: z.string() })),
});

const levelOut = (scope: Scope) => ({
  scalars: [...scope.scalars],
  blocks: [...(scope.blocks ?? [])],
  partials: Object.entries(scope.partials ?? {}).map(([name, p]) => ({
    name,
    locked: p.locked === true,
  })),
});

const listsOut = (scope: Scope, prefix = ''): z.infer<typeof VariablesDto>['lists'] =>
  Object.entries(scope.lists ?? {}).flatMap(([name, item]) => [
    { path: `${prefix}${name}`, ...levelOut(item) },
    ...listsOut(item, `${prefix}${name}.`),
  ]);

const DocumentKindDto = z.object({
  kind: z.string(),
  label: z.string(),
  /** Locked blocks and two people (D-ADAPT-3). */
  statutory: z.boolean(),
  /** The variable set's version. */
  version: z.number().int(),
  variables: VariablesDto,
  /** Today's frame as a template: the one in force when no template is. */
  shipped: z.string(),
  /** How many sample documents the preview can print. */
  samples: z.number().int(),
});

export function registerDocumentTemplateRoutes(
  app: ZodApp,
  documents: readonly DocumentKind[],
): void {
  const byKind = new Map(documents.map((d) => [d.kind, d]));

  app.get(
    '/admin/customise/documents',
    {
      config: READ,
      schema: {
        operationId: 'listDocumentKinds',
        tags,
        response: { 200: z.object({ documents: z.array(DocumentKindDto) }) },
      },
    },
    async () => ({
      documents: documents.map((d) => ({
        kind: d.kind,
        label: d.label,
        statutory: d.statutory,
        version: d.version,
        variables: { ...levelOut(d.variables), lists: listsOut(d.variables) },
        shipped: d.shipped,
        samples: d.samples.length,
      })),
    }),
  );

  app.post(
    '/admin/customise/documents/preview',
    {
      config: PREVIEW,
      schema: {
        operationId: 'previewDocumentTemplate',
        tags,
        body: z.object({
          documentKind: z.string().regex(DOCUMENT_KIND_PATTERN),
          html: z.string().min(1).max(200_000),
          /** Which sample to print; the first by default. */
          sample: z.number().int().min(0).max(20).default(0),
        }),
        response: {
          200: z.object({
            /** What activation would refuse, in words; empty when it would pass. */
            problems: z.array(z.string()),
            /**
             * The sample printed with it; null when the template does not parse or its HTML is
             * off the allow-list (a console showing it must not get a draft's scripts or frames).
             */
            html: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const { documentKind, html, sample } = request.body;
      const document = byKind.get(documentKind);
      if (!document) {
        throw new AppError(
          'NOT_FOUND',
          404,
          `${documentKind} is not a document this release prints.`,
        );
      }
      return templatePreview(document, html, sample);
    },
  );
}
