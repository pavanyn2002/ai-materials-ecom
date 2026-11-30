// An order's exceptions on Ops' order page and their AI summary (docs/design/grounded-assistance.md
// §3.5; plan TD-20; the workspace itself is supplier-fulfilment.md F7 to F10): the record as
// core-api answers it in words, and a summary's answer read into what the panel shows. core-api
// builds the facts and checks the summary against them; these only choose words. Pure:
// unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { AI_REASONS, type AiPanelState, type AiReason } from './ai';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type OrderExceptionView = Ok<'/admin/order-exceptions'>['exceptions'][number];

export const EXCEPTION_ID = /^oex_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A code as words: `delivery_failed` reads "delivery failed". */
export const codeWords = (code: string) => code.replace(/_/g, ' ');

/** A summary's point with the records it rests on. */
export interface SummaryPoint {
  text: string;
  cites: { key: string; text: string; source: { kind: string; label: string } }[];
}
export interface ExceptionSummary {
  points: SummaryPoint[];
}

/** Why there is no summary, beyond the reasons every assist has. */
export const NOTE_REASONS: Record<string, string> = {
  ...AI_REASONS,
  ungrounded:
    'No summary: what the model wrote did not hold to the exception’s record, so it is not shown. The record below has everything.',
  nothing_to_explain: 'No summary: there is nothing recorded to summarise yet.',
};

/** The route's answer, or the HTTP failure in its place, as the panel's state. */
export function summaryState(answer: unknown, httpStatus: number): AiPanelState<ExceptionSummary> {
  const body = answer as
    | { draft?: { points?: unknown } | null; reason?: unknown; meta?: { callId?: unknown } }
    | undefined;
  if (!body || typeof body !== 'object') {
    return {
      status: 'error',
      message:
        httpStatus === 403
          ? 'Your role cannot use this assist.'
          : httpStatus === 404
            ? 'This exception is not yours to read.'
            : 'Could not ask the assist. Refresh the page and try again.',
    };
  }
  if (body.draft === null || body.draft === undefined) {
    const reason = typeof body.reason === 'string' ? body.reason : 'failed';
    return {
      status: 'none',
      message: NOTE_REASONS[reason] ?? AI_REASONS['failed' satisfies AiReason],
    };
  }
  const points = body.draft.points;
  if (!Array.isArray(points) || typeof body.meta?.callId !== 'string') {
    return { status: 'none', message: AI_REASONS.invalid_output };
  }
  return {
    status: 'draft',
    draft: { points: points as SummaryPoint[] },
    callId: body.meta.callId,
  };
}

/** The records a point rests on, each named once. */
export const sourcesOf = (point: SummaryPoint): string[] => [
  ...new Set(point.cites.map((c) => c.source.label)),
];
