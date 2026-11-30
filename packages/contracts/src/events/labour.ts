// Labour hiring events (core-api labour module, docs/design/labour-hiring.md §5, FG-10). Ids,
// dates, counts and paise only: never a worker's name, phone or document (L8).
import { z } from 'zod';
import { defineEvent } from './define-event';

/**
 * A wage run was drafted and waits for someone with `org:money:manage` to approve it
 * (handoff-notifications.md H2). The business's owners hear of it.
 */
export const WageRunCreatedV1 = defineEvent(
  'labour.wage_run.created.v1',
  z.object({
    runId: z.string().startsWith('lwr_'),
    orgId: z.string().startsWith('org_'),
    from: z.iso.date(),
    to: z.iso.date(),
    lines: z.number().int().min(0),
    netPaise: z.string().regex(/^\d+$/),
  }),
);
