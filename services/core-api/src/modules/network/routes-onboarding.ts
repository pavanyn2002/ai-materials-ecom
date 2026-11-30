// Applications started on WhatsApp (docs/design/whatsapp-onboarding.md §4): Comms saves a flow's
// answers, its documents and asks for a one-time link; the person who opens it, signed in, claims
// the draft and their app fills the application form from it.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { OnboardingDraft } from './onboarding-drafts';
import {
  BUSINESS_TYPES,
  GSTIN_PATTERN,
  PAN_PATTERN,
  PINCODE_PATTERN,
  PINCODES_BOUND,
  PROFESSIONS,
  TRADES_BOUND,
} from './rules';
import type { NetworkService } from './service';
import { TRADE_CODE } from './vendor-trades';

const COMMS = { auth: { permission: 'network:drafts:write', kinds: ['service'] } } as const;
const PERSON = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['network'];
const When = z.iso.datetime();
const DraftId = z.string().regex(/^obd_[0-9A-HJKMNP-TV-Z]{26}$/);
const Params = z.object({ id: DraftId });
const KINDS = ['vendor', 'seller', 'trade_buyer'] as const;
/** A draft document as Media's `kyc_document` takes it: 10 MB, base64 (W6). */
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_CHARS = Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4;

const DraftBody = z
  .object({
    kind: z.enum(KINDS),
    phone: z.string().trim().min(8).max(20),
    conversationRef: z.string().regex(/^cnv_[0-9A-HJKMNP-TV-Z]{26}$/),
    /** Comms' flow: the same flow again keeps the draft's documents and link (§3.3). */
    flowRef: z
      .string()
      .regex(/^wfl_[0-9A-HJKMNP-TV-Z]{26}$/)
      .nullable()
      .default(null),
    displayName: z.string().trim().min(2).max(120),
    legalName: z.string().trim().min(2).max(200),
    businessType: z.enum(BUSINESS_TYPES),
    gstClassification: z.enum(['registered', 'unregistered']),
    pan: z.string().regex(PAN_PATTERN, 'a PAN'),
    gstin: z.string().regex(GSTIN_PATTERN, 'a GSTIN').nullable().default(null),
    trades: z.array(z.string().regex(TRADE_CODE, 'a trade code')).max(TRADES_BOUND).default([]),
    servicePincodes: z.array(z.string().regex(PINCODE_PATTERN)).max(PINCODES_BOUND).default([]),
    profession: z.enum(PROFESSIONS).nullable().default(null),
  })
  // I4: a GSTIN is issued on its PAN; a seller is registered (network.md I3).
  .refine((d) => d.gstClassification === 'unregistered' || d.gstin !== null, {
    path: ['gstin'],
    message: 'A registered business has a GSTIN.',
  })
  .refine((d) => d.gstin === null || d.gstin.slice(2, 12) === d.pan, {
    path: ['gstin'],
    message: 'The GSTIN must be issued on this PAN.',
  })
  .refine((d) => d.kind !== 'seller' || d.gstClassification === 'registered', {
    path: ['gstClassification'],
    message: 'Sellers are GST-registered.',
  });

const DraftDto = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  status: z.enum(['open', 'claimed', 'applied', 'discarded', 'expired']),
  displayName: z.string(),
  legalName: z.string(),
  businessType: z.enum(BUSINESS_TYPES),
  gstClassification: z.enum(['registered', 'unregistered']),
  /** The person's own PAN, to fill their form; only ever to the person who claimed the draft. */
  pan: z.string(),
  gstin: z.string().nullable(),
  trades: z.array(z.string()),
  servicePincodes: z.array(z.string()),
  profession: z.enum(PROFESSIONS).nullable(),
  /** How many document photos arrived; Ops see them once the application is saved. */
  documents: z.number().int(),
  expiresAt: When,
});

const draftOut = (d: OnboardingDraft): z.infer<typeof DraftDto> => ({
  id: d.id,
  kind: d.kind,
  status: d.status,
  // A draft the routes show is open or claimed, and so still has them (W4).
  displayName: d.displayName ?? '',
  legalName: d.legalName ?? '',
  businessType: d.businessType,
  gstClassification: d.gstClassification,
  pan: d.pan,
  gstin: d.gstin,
  trades: d.trades,
  servicePincodes: d.servicePincodes,
  profession: d.profession,
  documents: d.documents.length,
  expiresAt: d.expiresAt.toISOString(),
});

const personOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'For signed-in people.');
  return {
    userId: principal.userId,
    actor: { type: 'user' as const, id: principal.userId, requestId: request.id },
  };
};
const comms = (request: FastifyRequest) => ({
  type: 'system' as const,
  id: 'comms',
  requestId: request.id,
});

export function registerOnboardingDraftRoutes(app: ZodApp, network: NetworkService): void {
  const { drafts } = network;

  app.put(
    '/internal/onboarding-drafts',
    {
      config: COMMS,
      schema: {
        operationId: 'saveOnboardingDraft',
        tags,
        body: DraftBody,
        response: { 200: z.object({ id: z.string() }) },
      },
    },
    async (request) => {
      const { id } = await drafts.save(request.body, comms(request));
      return { id };
    },
  );

  app.post(
    '/internal/onboarding-drafts/:id/documents',
    {
      config: COMMS,
      bodyLimit: MAX_DOCUMENT_CHARS + 4096,
      schema: {
        operationId: 'addOnboardingDraftDocument',
        tags,
        params: Params,
        body: z.object({
          /** The provider's media id: the same file twice is taken once. */
          sourceRef: z.string().min(1).max(200),
          contentType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
          dataBase64: z
            .string()
            .min(4)
            .max(MAX_DOCUMENT_CHARS)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64'),
        }),
        response: {
          200: z.object({ mediaId: z.string() }),
          201: z.object({ mediaId: z.string() }),
        },
      },
    },
    async (request, reply) => {
      const { sourceRef, contentType, dataBase64 } = request.body;
      const { mediaId, replayed } = await drafts.addDocument(
        request.params.id,
        { sourceRef, contentType, bytes: new Uint8Array(Buffer.from(dataBase64, 'base64')) },
        comms(request),
      );
      return reply.code(replayed ? 200 : 201).send({ mediaId });
    },
  );

  app.post(
    '/internal/onboarding-drafts/:id/handover',
    {
      config: COMMS,
      schema: {
        operationId: 'handOverOnboardingDraft',
        tags,
        params: Params,
        response: { 200: z.object({ token: z.string(), expiresAt: When }) },
      },
    },
    async (request) => {
      const { token, expiresAt } = await drafts.handover(request.params.id, comms(request));
      return { token, expiresAt: expiresAt.toISOString() };
    },
  );

  app.post(
    '/internal/onboarding-drafts/:id/discard',
    {
      config: COMMS,
      schema: {
        operationId: 'discardOnboardingDraft',
        tags,
        params: Params,
        response: {
          200: z.object({
            /** `discarded`, or the state it was already in (a claimed draft is its person's). */
            status: z.enum(['open', 'claimed', 'applied', 'discarded', 'expired']),
          }),
        },
      },
    },
    async (request) => ({
      status: await drafts.discardOpen(request.params.id, comms(request)),
    }),
  );

  app.post(
    '/v1/me/onboarding-drafts/claim',
    {
      config: PERSON,
      schema: {
        operationId: 'claimOnboardingDraft',
        tags,
        body: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
        response: { 200: DraftDto },
      },
    },
    async (request) => {
      const { userId, actor } = personOf(request);
      return draftOut(await drafts.claim(request.body.token, userId, actor));
    },
  );

  app.get(
    '/v1/me/onboarding-drafts/:id',
    {
      config: PERSON,
      schema: {
        operationId: 'getMyOnboardingDraft',
        tags,
        params: Params,
        response: { 200: DraftDto },
      },
    },
    async (request) => draftOut(await drafts.mine(request.params.id, personOf(request).userId)),
  );

  app.delete(
    '/v1/me/onboarding-drafts/:id',
    {
      config: PERSON,
      schema: {
        operationId: 'discardMyOnboardingDraft',
        tags,
        params: Params,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { userId, actor } = personOf(request);
      await drafts.discard(request.params.id, userId, actor);
      return reply.code(204).send(null);
    },
  );
}
