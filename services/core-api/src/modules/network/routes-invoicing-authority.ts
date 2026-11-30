// The written authority to issue a business's tax invoices on its behalf (TC-08; FG-06 for sellers):
// the owner reads the text in force and accepts it (Pro, Seller Hub), or withdraws it, with its
// history; the owner declares its turnover band, which decides whether its documents need an IRN
// (seller-invoicing.md §3); Ops list the registered vendors and sellers and where each stands.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { AUTHORITY_VERSION_PATTERN } from './invoicing-authority-settings';
import {
  AUTHORITY_PARTY_KINDS,
  AUTHORITY_STATUSES,
  type AuthorityEvent,
  type AuthorityPartyKind,
  type AuthorityRow,
  type AuthorityState,
  type AuthorityTerms,
} from './invoicing-authority';
import type { NetworkService } from './service';
import type { EinvoicingView } from './supplier-einvoicing';
import { TURNOVER_BANDS } from './supplier-einvoicing-rules';

const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
} as const;
const OPS_READ = { auth: { permission: 'network:read', kinds: ['staff'] } } as const;

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });

const Terms = z.object({
  required: z.boolean(),
  honourEarlier: z.boolean(),
  version: z.string(),
  text: z.string(),
  textSha256: z.string(),
  /** FG-06: the last IST day (YYYY-MM-DD) a business without a current acceptance is invoiced. */
  graceUntil: z.string().nullable(),
});
const Acceptance = z.object({
  id: z.string(),
  version: z.string(),
  textSha256: z.string(),
  acceptedBy: z.string(),
  acceptedAt: z.string(),
  method: z.enum(['click_through']),
});
const State = {
  status: z.enum(AUTHORITY_STATUSES),
  /** An invoice may be issued in the business's name now. */
  authorises: z.boolean(),
  /** Authorised only by the grace (FG-06). */
  inGrace: z.boolean(),
  /** The latest acceptance of the current round (none since a withdrawal). */
  latest: Acceptance.nullable(),
};
/** FG-06: the supplier's declared turnover band and whether its documents need an IRN. */
const Einvoicing = z.object({
  band: z.enum(TURNOVER_BANDS).nullable(),
  declaredAt: z.string().nullable(),
  /** Its documents to a business buyer are registered at the IRP. */
  applies: z.boolean(),
  /** `tax.einvoice.supplier_threshold_paise` now. */
  thresholdPaise: z.string(),
});
const HistoryEvent = z.object({
  event: z.enum(['accepted', 'revoked']).describe('An acceptance or a withdrawal'),
  id: z.string(),
  at: z.string(),
  by: z.string(),
  round: z.number().int(),
  version: z.string().nullable(),
  reason: z.string().nullable(),
});
const OwnerView = z.object({
  terms: Terms,
  ...State,
  /** Only a registered business has invoices issued in its own name. */
  needed: z.boolean(),
  partyKind: z.string().describe('The kind of business: vendor, seller or trade_buyer'),
  /** Acceptances and withdrawals, newest first (FG-06). */
  history: z.array(HistoryEvent),
  einvoicing: Einvoicing,
});
const OpsList = z.object({
  terms: Terms.omit({ text: true }),
  parties: z.array(
    z.object({
      orgId: z.string(),
      legalName: z.string(),
      partyStatus: z.string().describe("The business's network status"),
      partyKind: z.enum(AUTHORITY_PARTY_KINDS),
      ...State,
      einvoicing: Einvoicing.omit({ declaredAt: true }),
    }),
  ),
});

const acceptanceOut = (row: AuthorityRow | null) =>
  row && {
    id: row.id,
    version: row.version,
    textSha256: row.textSha256,
    acceptedBy: row.acceptedBy,
    acceptedAt: row.acceptedAt.toISOString(),
    method: row.method,
  };
const termsOut = ({ textRowId: _row, ...terms }: AuthorityTerms) => terms;
const stateOut = (state: AuthorityState) => ({
  status: state.status,
  authorises: state.authorises,
  inGrace: state.inGrace,
  latest: acceptanceOut(state.latest),
});
const historyOut = (event: AuthorityEvent) => ({
  event: event.event,
  id: event.id,
  at: event.at.toISOString(),
  by: event.by,
  round: event.round,
  version: event.event === 'accepted' ? event.version : null,
  reason: event.event === 'revoked' ? event.reason : null,
});
const einvoicingOut = (view: EinvoicingView) => ({
  band: view.band,
  declaredAt: view.declaredAt?.toISOString() ?? null,
  applies: view.applies,
  thresholdPaise: String(view.thresholdPaise),
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Owners only.');
  return { type: 'user' as const, id: principal.userId, requestId: request.id };
};

export function registerInvoicingAuthorityRoutes(app: ZodApp, network: NetworkService): void {
  const tags = ['network'];
  const ownerView = async (orgId: string) => {
    const [view, einvoicing] = await Promise.all([
      network.invoicingAuthority(orgId),
      network.einvoicingOf(orgId),
    ]);
    return {
      terms: termsOut(view.terms),
      ...stateOut(view),
      needed: view.needed,
      partyKind: view.partyKind,
      history: view.history.map(historyOut),
      einvoicing: einvoicingOut(einvoicing),
    };
  };

  app.get(
    '/v1/orgs/:orgId/network/invoicing-authority',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'getInvoicingAuthority',
        tags,
        params: OrgParams,
        response: { 200: OwnerView },
      },
    },
    async (request) => ownerView(request.params.orgId),
  );

  app.post(
    '/v1/orgs/:orgId/network/invoicing-authority',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'acceptInvoicingAuthority',
        tags,
        params: OrgParams,
        /** The version and the words (their SHA-256) the owner read, and its acceptance. */
        body: z.object({
          version: z.string().regex(new RegExp(AUTHORITY_VERSION_PATTERN), 'a version'),
          textSha256: z.string().regex(/^[0-9a-f]{64}$/, 'the SHA-256 of the text read'),
          accept: z.literal(true),
        }),
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      await network.acceptInvoicingAuthority(
        orgId,
        { version: request.body.version, textSha256: request.body.textSha256 },
        actorOf(request),
      );
      return ownerView(orgId);
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/invoicing-authority/revoke',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'revokeInvoicingAuthority',
        tags,
        params: OrgParams,
        /** FG-06: the owner withdraws the authority; documents already issued are not affected. */
        body: z.object({
          confirm: z.literal(true),
          reason: z.string().trim().min(1).max(500).optional(),
        }),
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      await network.revokeInvoicingAuthority(
        orgId,
        { reason: request.body.reason ?? null },
        actorOf(request),
      );
      return ownerView(orgId);
    },
  );

  app.put(
    '/v1/orgs/:orgId/network/einvoicing',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'declareEinvoicing',
        tags,
        params: OrgParams,
        /** FG-06: the highest aggregate turnover in any financial year since 2017-18, as a band. */
        body: z.object({ turnoverBand: z.enum(TURNOVER_BANDS) }),
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      await network.declareEinvoicing(orgId, request.body.turnoverBand, actorOf(request));
      return ownerView(orgId);
    },
  );

  app.get(
    '/admin/network/invoicing-authorities',
    {
      config: OPS_READ,
      schema: {
        operationId: 'listInvoicingAuthorities',
        tags,
        querystring: z.object({
          status: z.enum(AUTHORITY_STATUSES).optional(),
          kind: z.enum(AUTHORITY_PARTY_KINDS).optional(),
        }),
        response: { 200: OpsList },
      },
    },
    async (request) => {
      const { terms, parties } = await network.invoicingAuthorities({
        status: request.query.status,
        kind: request.query.kind,
      });
      const bands = await network.einvoicingOfMany(parties.map((p) => p.party.orgId));
      const { text: _text, ...shown } = termsOut(terms);
      return {
        terms: shown,
        parties: parties.map((entry) => {
          const { declaredAt: _at, ...einvoicing } = einvoicingOut(bands.get(entry.party.orgId)!);
          return {
            orgId: entry.party.orgId,
            legalName: entry.party.legalName,
            partyStatus: entry.party.status,
            partyKind: entry.party.kind as AuthorityPartyKind,
            ...stateOut(entry),
            einvoicing,
          };
        }),
      };
    },
  );
}
