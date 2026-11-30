// Identity's part in self-service data rights, for services only (docs/design/data-rights.md
// §4.2): the person's export, what blocks their erasure, the erasure itself, and when a session
// last confirmed a step-up code, which core-api checks before it opens a request (I1), and the
// account consent the person acts under, which the request keeps (dpdp-loose-ends.md A3).
import type { ZodApp } from '@platform/http';
import {
  EraseBody,
  ErasureBlockers,
  ErasureOutcome,
  PersonalDataExport,
  PersonalDataUserId,
} from '@platform/contracts/data-rights';
import { z } from 'zod';
import type { ConsentService } from './consents';
import type { IdentityPersonalData } from './personal-data';

const UserParams = z.object({ userId: PersonalDataUserId });
const SessionId = z.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/);

export function registerPersonalDataRoutes(
  app: ZodApp,
  deps: { personalData: IdentityPersonalData; consents: Pick<ConsentService, 'accountConsent'> },
): void {
  app.get(
    '/internal/personal-data/:userId',
    {
      config: { auth: { permission: 'privacy:data:export', kinds: ['service'] } },
      schema: {
        operationId: 'exportPersonalData',
        tags: ['internal'],
        params: UserParams,
        response: { 200: PersonalDataExport },
      },
    },
    async (request) => deps.personalData.export(request.params.userId),
  );

  app.get(
    '/internal/personal-data/:userId/blockers',
    {
      config: { auth: { permission: 'privacy:data:export', kinds: ['service'] } },
      schema: {
        operationId: 'personalDataBlockers',
        tags: ['internal'],
        params: UserParams,
        response: { 200: ErasureBlockers },
      },
    },
    async (request) => ({ blockers: await deps.personalData.blockers(request.params.userId) }),
  );

  // Idempotent: core-api repeats it after a lapsed lease (data-rights.md §7).
  app.post(
    '/internal/personal-data/:userId/erase',
    {
      config: { auth: { permission: 'privacy:data:erase', kinds: ['service'] } },
      schema: {
        operationId: 'erasePersonalData',
        tags: ['internal'],
        params: UserParams,
        body: EraseBody,
        response: { 200: ErasureOutcome },
      },
    },
    async (request) =>
      deps.personalData.erase(request.params.userId, { requestId: request.body.requestId }),
  );

  // A3: the account consent in force, by its id and notice version; null when there is none.
  app.get(
    '/internal/personal-data/:userId/consent',
    {
      config: { auth: { permission: 'privacy:data:export', kinds: ['service'] } },
      schema: {
        operationId: 'personalDataConsent',
        tags: ['internal'],
        params: UserParams,
        response: {
          200: z.object({
            consent: z
              .object({
                id: z.string(),
                noticeVersion: z.string(),
                givenAt: z.iso.datetime(),
              })
              .nullable(),
          }),
        },
      },
    },
    async (request) => {
      const consent = await deps.consents.accountConsent(request.params.userId);
      return {
        consent: consent && { ...consent, givenAt: consent.givenAt.toISOString() },
      };
    },
  );

  // Null when the session is not that user's or never confirmed a code (identity.md §4.6).
  app.get(
    '/internal/sessions/:sessionId/step-up',
    {
      config: { auth: { permission: 'sessions:step_up:read', kinds: ['service'] } },
      schema: {
        operationId: 'sessionStepUp',
        tags: ['internal'],
        params: z.object({ sessionId: SessionId }),
        querystring: z.object({ userId: PersonalDataUserId }),
        response: { 200: z.object({ stepUpAt: z.iso.datetime().nullable() }) },
      },
    },
    async (request) => {
      const at = await deps.personalData.stepUpAt(request.params.sessionId, request.query.userId);
      return { stepUpAt: at ? at.toISOString() : null };
    },
  );
}
