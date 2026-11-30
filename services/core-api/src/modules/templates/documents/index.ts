// Document template types with a renderer (docs/design/templates.md §2, §3). Each has a content
// schema, the variables its renderer needs, and a pure render; `quote` and `catalogue_upload`
// first load what they need from other modules through ports. `boq` and `board` are R2.
import { AppError } from '@platform/kernel';
import type { z } from 'zod';
import {
  CatalogueUploadContent,
  CatalogueUploadVariables,
  checkCatalogueUpload,
  loadCatalogueUpload,
  renderCatalogueUpload,
} from './catalogue-upload';
import { CHECKLIST } from './checklist';
import { CONTRACT } from './contract';
import { MACRO } from './macro';
import { PLAN } from './plan';
import type { RenderContext, TemplatePorts } from './ports';
import { checkQuote, loadQuote, QuoteContent, QuoteVariables, renderQuote } from './quote';
import { parseVariables } from './shared';
import { VIEW } from './view';

export { allocate, PlanContent, renderPlan } from './plan';
export { QuoteContent, QuoteVariables, renderQuote } from './quote';
export type { RenderContext, TemplatePorts, UploadSchema, WorkItemFacts } from './ports';

interface Kind {
  content: z.ZodType;
  variables: z.ZodType;
  /** Checked on save, beyond the content's shape. */
  check?: (content: never, ports: TemplatePorts) => void | Promise<void>;
  /** Reads what the render needs from other modules, before the pure render. */
  load?: (
    content: never,
    variables: never,
    ports: TemplatePorts,
    context: RenderContext,
  ) => Promise<unknown>;
  render: (content: never, variables: never, loaded: never) => Record<string, unknown>;
}

const KINDS = {
  plan: PLAN,
  contract: CONTRACT,
  checklist: CHECKLIST,
  macro: MACRO,
  view: VIEW,
  quote: {
    content: QuoteContent,
    variables: QuoteVariables,
    check: checkQuote,
    load: loadQuote,
    render: renderQuote,
  },
  catalogue_upload: {
    content: CatalogueUploadContent,
    variables: CatalogueUploadVariables,
    check: checkCatalogueUpload,
    load: (content: CatalogueUploadContent, _variables: unknown, ports: TemplatePorts) =>
      loadCatalogueUpload(content, ports),
    render: (content: CatalogueUploadContent, _variables: unknown, loaded: never) =>
      renderCatalogueUpload(content, loaded),
  },
} as const;
export type DocumentTypeName = keyof typeof KINDS;

const kind = (type: DocumentTypeName) => KINDS[type] as unknown as Kind;

/** Types that read other modules need the ports to save and render. */
const needsPorts = (type: DocumentTypeName) => kind(type).load !== undefined;

export const isDocumentType = (type: string): type is DocumentTypeName => type in KINDS;

export const documentContent = (type: DocumentTypeName) =>
  kind(type).content as unknown as z.ZodType<Record<string, unknown>>;

function portsFor(type: DocumentTypeName, ports: TemplatePorts | undefined): TemplatePorts {
  if (!ports) {
    throw new AppError(
      'RENDERER_NOT_AVAILABLE',
      422,
      `${type} templates need the catalogue and pricing.`,
    );
  }
  return ports;
}

/** Extra checks on save beyond the content's shape. */
export async function checkDocument(
  type: DocumentTypeName,
  content: unknown,
  ports?: TemplatePorts,
): Promise<void> {
  const k = kind(type);
  if (!k.check) return;
  await k.check(
    k.content.parse(content) as never,
    needsPorts(type) ? portsFor(type, ports) : (ports as never),
  );
}

/**
 * Renders a version (T2: for the data loaded, the same version and variables give the same
 * document). `context` says whose rate cards apply and when.
 */
export async function renderDocument(
  type: DocumentTypeName,
  content: unknown,
  variables: unknown,
  env: { ports?: TemplatePorts | undefined; context?: RenderContext | undefined } = {},
): Promise<Record<string, unknown>> {
  const k = kind(type);
  const parsed = k.content.safeParse(content);
  if (!parsed.success) {
    // Stored content was checked on save; a schema that has since tightened lands here.
    throw new AppError('TEMPLATE_OUTDATED', 422, 'This version no longer matches its type.');
  }
  const vars = parseVariables(k.variables, variables);
  let loaded: unknown;
  if (k.load) {
    if (!env.context) throw new Error(`Rendering ${type} needs a context (owners and time).`);
    loaded = await k.load(
      parsed.data as never,
      vars as never,
      portsFor(type, env.ports),
      env.context,
    );
  }
  return k.render(parsed.data as never, vars as never, loaded as never);
}
