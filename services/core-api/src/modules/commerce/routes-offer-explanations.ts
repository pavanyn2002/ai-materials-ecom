// A note on an RFQ's comparison over HTTP (docs/design/grounded-assistance.md §5; plan TD-20).
// For the RFQ's readers only, as the comparison itself (routes-rfq-compare.ts); it writes nothing.
import { type FastifyRequest, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { ASSIST_NOTES_PER_HOUR } from './assist-settings';
import { Id } from './dto';
import { NoteDto, noteOut } from './grounded';
import type { OfferExplanations } from './offer-explanations';
import { withAccess } from './routes-boqs';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const perPerson = (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal
    ? `notes:${request.principal.userId}`
    : request.ip;

export function registerOfferExplanationRoutes(
  app: ZodApp,
  deps: { explanations: OfferExplanations; settings: SettingsReader },
): void {
  app.post(
    '/v1/rfqs/:id/comparison/note',
    {
      config: {
        ...USER,
        rateLimit: {
          max: () => deps.settings.at(ASSIST_NOTES_PER_HOUR),
          timeWindow: '1 hour',
          keyGenerator: perPerson,
        },
      },
      schema: {
        operationId: 'compareRfqNote',
        tags: ['rfqs'],
        params: z.object({ id: Id('rfq') }),
        /** A note with its sources, or `{ draft: null, reason }`; nothing is written (A6, A7). */
        response: { 200: NoteDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) =>
        noteOut(
          await deps.explanations.note(access, request.params.id, (callId, why, purpose) =>
            request.log.warn({ callId, why, purpose }, 'an AI note was not grounded'),
          ),
        ),
      ),
  );
}
