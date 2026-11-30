// A buying organisation's procurement contexts over HTTP (docs/design/purchasing.md P2, §4;
// plan TD-02): its members list its sites and jobs; members who prepare its purchases open,
// rename, close and reopen them, and give each its address, one of the business's own (P6,
// TD-04). Organisation-scoped: the session's active organisation only.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { actorOf, Id, When } from './dto';
import { MAX_CONTEXT_NAME, type ProcurementContexts } from './procurement-contexts';
import {
  PROCUREMENT_CONTEXT_KINDS,
  PROCUREMENT_CONTEXT_STATUSES,
  type ProcurementContext,
} from './schema-procurement';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['procurement-contexts'];

const OrgParams = z.object({ orgId: Id('org') });
const ContextParams = OrgParams.extend({ contextId: Id('pcx') });
const Name = z.string().trim().min(1).max(MAX_CONTEXT_NAME);

const ContextDto = z.object({
  id: z.string(),
  name: z.string(),
  /** `standalone`: a site bought for without a job here; `project`: the business's job. */
  kind: z.enum(PROCUREMENT_CONTEXT_KINDS),
  projectId: z.string().nullable(),
  /** A closed one keeps what was bought for it and takes nothing new. */
  status: z.enum(PROCUREMENT_CONTEXT_STATUSES),
  /** P6: the site's address, one of the business's own in Identity; null until one is chosen. */
  siteAddressId: z.string().nullable(),
  /** The member who opened it. */
  createdBy: z.string(),
  createdAt: When,
  updatedAt: When,
});

const contextOut = (c: ProcurementContext): z.infer<typeof ContextDto> => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  projectId: c.projectId,
  status: c.status,
  siteAddressId: c.siteAddressId,
  createdBy: c.createdBy,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

export function registerProcurementContextRoutes(app: ZodApp, contexts: ProcurementContexts) {
  app.get(
    '/v1/orgs/:orgId/procurement-contexts',
    {
      config: READ,
      schema: {
        operationId: 'procurementContexts',
        tags,
        params: OrgParams,
        response: { 200: z.object({ contexts: z.array(ContextDto) }) },
      },
    },
    async (request) => ({
      contexts: (await contexts.list(request.params.orgId)).map(contextOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/procurement-contexts',
    {
      config: PREPARE,
      schema: {
        operationId: 'openProcurementContext',
        tags,
        params: OrgParams,
        /**
         * P2: a site, or with `projectId` a job the business is contracted for; with
         * `siteAddressId` its address, one of the business's own (P6). 422 `CONTEXT_INVALID`; 409
         * `CONTEXT_NAME_TAKEN` (an open site has the name), `CONTEXT_LIMIT`.
         */
        body: z.object({
          name: Name,
          projectId: Id('prj').optional(),
          siteAddressId: Id('adr').optional(),
        }),
        response: { 201: ContextDto },
      },
    },
    async (request, reply) => {
      const opened = await contexts.open(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(contextOut(opened));
    },
  );

  app.patch(
    '/v1/orgs/:orgId/procurement-contexts/:contextId',
    {
      config: PREPARE,
      schema: {
        operationId: 'changeProcurementContext',
        tags,
        params: ContextParams,
        /**
         * P2: renamed, closed or reopened; P6: given an address of the business, or with null
         * left without one. 404; 422 `CONTEXT_INVALID`; 409 as when opening.
         */
        body: z.object({
          name: Name.optional(),
          status: z.enum(PROCUREMENT_CONTEXT_STATUSES).optional(),
          siteAddressId: Id('adr').nullable().optional(),
        }),
        response: { 200: ContextDto },
      },
    },
    async (request) => {
      const { orgId, contextId } = request.params;
      return contextOut(await contexts.change(orgId, contextId, request.body, actorOf(request)));
    },
  );
}
