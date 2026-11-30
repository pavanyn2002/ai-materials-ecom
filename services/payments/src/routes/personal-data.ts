// Payments' part of self-service data rights for core-api (docs/design/data-rights.md §4.2): a
// person's export, the open business that blocks their erasure (money held or being refunded),
// and the erasure itself. For services holding `privacy:data:export` or `privacy:data:erase`
// only.
import {
  EraseBody,
  ErasureBlockers,
  ErasureOutcome,
  PersonalDataExport,
  PersonalDataUserId,
} from '@platform/contracts/data-rights';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import type { PersonalData } from '../personal-data';

const EXPORT = { auth: { permission: 'privacy:data:export', kinds: ['service'] } } as const;
const ERASE = { auth: { permission: 'privacy:data:erase', kinds: ['service'] } } as const;
const tags = ['internal'];
const Params = z.object({ userId: PersonalDataUserId });

export function registerPersonalDataRoutes(app: ZodApp, personalData: PersonalData): void {
  app.get(
    '/internal/personal-data/:userId',
    {
      config: EXPORT,
      schema: {
        operationId: 'exportPersonalData',
        tags,
        params: Params,
        response: { 200: PersonalDataExport },
      },
    },
    async (request) => personalData.export(request.params.userId),
  );

  app.get(
    '/internal/personal-data/:userId/blockers',
    {
      config: EXPORT,
      schema: {
        operationId: 'personalDataBlockers',
        tags,
        params: Params,
        response: { 200: ErasureBlockers },
      },
    },
    async (request) => ({ blockers: await personalData.blockers(request.params.userId) }),
  );

  app.post(
    '/internal/personal-data/:userId/erase',
    {
      config: ERASE,
      schema: {
        operationId: 'erasePersonalData',
        tags,
        params: Params,
        body: EraseBody,
        response: { 200: ErasureOutcome },
      },
    },
    async (request) =>
      personalData.erase(request.params.userId, { requestId: request.body.requestId }),
  );
}
