// Search filters drafted from a sentence, over HTTP (docs/design/grounded-assistance.md §3.4, §5;
// plan TD-20). For signed-in people (each has a daily quota at the gateway and an hourly
// limit here). The answer is a draft the page shows as filters to apply, or why there is none;
// nothing is searched or written here.
import { requirePrincipal } from '@platform/authz';
import { type FastifyRequest, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { MAX_SENTENCE } from './search-draft-rules';
import type { SearchDrafts } from './search-drafts';
import { SEARCH_DRAFTS_PER_HOUR } from './settings';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const perPerson = (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal
    ? `search-draft:${request.principal.userId}`
    : request.ip;

const DraftDto = z.object({
  /** The words left to search for: the visitor's own. */
  q: z.string(),
  category: z.object({ slug: z.string(), name: z.string() }).nullable(),
  /** As Search takes `f.<key>=<value>`, with the facet's name for the page. */
  facets: z.array(z.object({ key: z.string(), label: z.string(), value: z.string() })),
  brands: z.array(z.string()),
  price: z
    .object({ minPaise: z.number().int().nullable(), maxPaise: z.number().int().nullable() })
    .nullable(),
  inStock: z.boolean(),
  dispatchWithin: z.number().int().nullable(),
  /** What the AI named that the catalogue does not have, left out. */
  dropped: z.number().int(),
});
const Meta = z.object({
  aiGenerated: z.literal(true),
  purpose: z.string(),
  promptVersion: z.string(),
  model: z.string(),
  callId: z.string(),
});
const Reason = z.enum([
  'disabled',
  'quota',
  'refused',
  'invalid_output',
  'failed',
  /** The sentence named nothing the catalogue filters by; the plain search stands. */
  'nothing_drafted',
]);

export function registerSearchDraftRoutes(
  app: ZodApp,
  deps: { drafts: SearchDrafts; settings: SettingsReader },
): void {
  app.post(
    '/v1/catalogue/search-draft',
    {
      config: {
        ...USER,
        rateLimit: {
          max: () => deps.settings.at(SEARCH_DRAFTS_PER_HOUR),
          timeWindow: '1 hour',
          keyGenerator: perPerson,
        },
      },
      schema: {
        operationId: 'draftSearchFilters',
        tags: ['catalogue'],
        body: z.object({ sentence: z.string().trim().min(3).max(MAX_SENTENCE) }),
        response: {
          200: z.union([
            z.object({ draft: DraftDto, meta: Meta }),
            z.object({ draft: z.null(), reason: Reason }),
          ]),
        },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request) as { userId: string };
      const answer = await deps.drafts.draft(request.body.sentence, principal.userId);
      return answer.ok
        ? { draft: answer.draft, meta: answer.meta }
        : { draft: null, reason: answer.reason };
    },
  );
}
