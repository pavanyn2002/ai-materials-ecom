// Pieces the document renderers share (docs/design/templates.md §2, §3).
import { AppError } from '@platform/kernel';
import { assertExpressionsOnly, compileTemplate } from '@platform/templating';
import { z } from 'zod';

export const ServiceCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'a service code');
export const TemplateKey = z.string().regex(/^[a-z][a-z0-9_.-]{1,99}$/, 'a template key');
export const Title = z.string().trim().min(2).max(160);
export const PaiseString = z.string().regex(/^\d{1,15}$/, 'whole paise as a string');
export const IsoDate = z.iso.date();

/** A document type: what its content holds, an example, and how it renders. */
export interface DocumentType<C, V, D> {
  content: z.ZodType<C>;
  /** Checked on save, beyond the content's shape (e.g. that text compiles). */
  check?: (content: C) => void;
  /** The variables the renderer itself needs; templates may add their own. */
  variables: z.ZodType<V>;
  render: (content: C, variables: V) => D;
}

/** T6: expressions only; blocks, partials, comments and raw output are refused. */
export function refuseLogic(source: string, where: string): void {
  try {
    assertExpressionsOnly(source, `${where} may hold {{expressions}} only.`);
  } catch (error) {
    throw new AppError('VALIDATION_FAILED', 400, (error as Error).message);
  }
  compileTemplate(source, { escape: 'none' });
}

/**
 * Fills `{{expressions}}`; a missing variable is an error, never an empty string (T6). The rule
 * is checked again here, so a version saved under an older check still cannot run logic.
 */
export function fill(source: string, variables: object, escape: 'html' | 'none'): string {
  assertExpressionsOnly(source);
  try {
    return compileTemplate(source, { escape })(variables as Record<string, unknown>);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('VARIABLES_INVALID', 422, 'The variables do not fill the template.', {
      errors: [(error as Error).message.split('\n')[0]],
    });
  }
}

/** Parses a renderer's variables, answering VARIABLES_INVALID like the template's own schema. */
export function parseVariables<V>(schema: z.ZodType<V>, variables: unknown): V {
  const parsed = schema.safeParse(variables);
  if (parsed.success) return parsed.data;
  throw new AppError('VARIABLES_INVALID', 422, 'The variables do not match the template.', {
    errors: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`),
  });
}
