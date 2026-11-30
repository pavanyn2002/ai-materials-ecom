// Ops' AI settings (docs/design/ai-gateway.md §4): staff only; reading needs ai:read, changing a
// purpose needs ai:manage and is audited. Features draft in process; there is no public AI route.
import { requirePrincipal } from '@platform/authz';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { AI_OUTCOMES } from './schema';
import type { Ai, AiPurposeView } from './service';

const READ = { auth: { permission: 'ai:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'ai:manage', kinds: ['staff'] } } as const;
const tags = ['ai'];

const Counts = z.object(Object.fromEntries(AI_OUTCOMES.map((o) => [o, z.number().int()])));
const Purpose = z.object({
  purpose: z.string(),
  description: z.string(),
  promptVersion: z.string(),
  effort: z.string(),
  available: z.boolean(),
  enabled: z.boolean(),
  dailyQuota: z.number().int(),
  defaultDailyQuota: z.number().int(),
  version: z.number().int().nullable(),
  today: Counts,
  lastSevenDays: Counts,
});
const Params = z.object({ purpose: z.string().regex(/^[a-z][a-z0-9_]{2,47}$/) });
const Change = z.object({
  enabled: z.boolean(),
  dailyQuota: z.number().int().min(0).max(100_000),
  /** The version read; omitted to change regardless. */
  version: z.number().int().min(0).optional(),
});

const out = (view: AiPurposeView): z.infer<typeof Purpose> => view;

export function registerAiRoutes(app: ZodApp, ai: Ai): void {
  app.get(
    '/admin/ai/purposes',
    {
      config: READ,
      schema: {
        operationId: 'listAiPurposes',
        tags,
        summary: 'AI purposes with their settings and recent calls',
        response: { 200: z.object({ items: z.array(Purpose) }) },
      },
    },
    async () => ({ items: (await ai.purposes()).map(out) }),
  );

  app.put(
    '/admin/ai/purposes/:purpose',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateAiPurpose',
        tags,
        summary: 'Switch an AI purpose on or off, or change its daily quota',
        params: Params,
        body: Change,
        response: { 200: Purpose },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request) as { userId: string };
      return out(
        await ai.update(request.params.purpose, request.body, {
          userId: principal.userId,
          requestId: request.id,
        }),
      );
    },
  );
}
