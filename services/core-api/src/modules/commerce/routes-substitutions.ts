// Substitutes for a BOQ row over HTTP (docs/design/grounded-assistance.md §5; plan TD-20):
// the plain view (differences worked out by rule), the AI note over it, and the buyer's
// approval. For the BOQ's owner only, as B11 says who that is (routes-boqs.ts `withAccess`);
// anyone else is told it does not exist (404). The view and the note write nothing.
import { type FastifyRequest, Paise, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { ASSIST_NOTES_PER_HOUR } from './assist-settings';
import { BOQ_ROWS_CEILING, type BoqVariant } from './boq-rules';
import type { BoqSubstitutions, SubstituteOffer, SubstitutesView } from './boq-substitutions';
import { actorOf, Id, When } from './dto';
import { NoteDto, noteOut } from './grounded';
import { withAccess } from './routes-boqs';
import type { BoqSubstitution } from './schema-substitutions';
import { DIFFERENCE_KINDS, SPEC_APPROVED_POLICIES } from './substitution-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['boqs'];
const perPerson = (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal
    ? `notes:${request.principal.userId}`
    : request.ip;

const RowParams = z.object({
  id: Id('boq'),
  rowNo: z.coerce.number().int().min(1).max(BOQ_ROWS_CEILING),
});
const Place = {
  city: z.string().trim().min(2).max(100),
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/, 'six digits')
    .optional(),
};

const DifferenceDto = z.object({
  key: z.string(),
  kind: z.enum(DIFFERENCE_KINDS),
  label: z.string(),
  /** Null: that side does not state it. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  material: z.boolean(),
});
const CardDto = z.object({
  variantId: z.string(),
  productId: z.string(),
  productSlug: z.string(),
  sku: z.string(),
  title: z.string(),
  brand: z.string(),
});
const OfferDto = z.object({
  offerId: z.string(),
  sellerOrgId: z.string(),
  /** Per unit, before GST. */
  pricePaise: Paise,
  unit: z.string(),
  deliveryDays: z.number().int(),
});
const SubstitutionDto = z.object({
  id: z.string(),
  rowNo: z.number().int(),
  fromVariantId: z.string(),
  toVariantId: z.string(),
  differences: z.array(DifferenceDto),
  acknowledged: z.array(z.string()),
  /** The note the buyer was shown was drafted by AI (A9). */
  aiNote: z.boolean(),
  approvedBy: z.string(),
  approvedAt: When,
});
const ViewDto = z.object({
  boqId: z.string(),
  rowNo: z.number().int(),
  enabled: z.boolean(),
  notes: z.boolean(),
  quantity: z.number().int(),
  current: z.object({ product: CardDto, offer: OfferDto.nullable() }),
  specApproval: z.object({ id: z.string(), policy: z.enum(SPEC_APPROVED_POLICIES) }).nullable(),
  substitutes: z.array(
    z.object({ product: CardDto, offer: OfferDto, differences: z.array(DifferenceDto) }),
  ),
  history: z.array(SubstitutionDto),
});

const card = (v: BoqVariant) => ({
  variantId: v.variantId,
  productId: v.productId,
  productSlug: v.productSlug,
  sku: v.sku,
  title: v.title,
  brand: v.brand,
});
const offerOut = (o: SubstituteOffer) => ({
  offerId: o.offerId,
  sellerOrgId: o.sellerOrgId,
  pricePaise: String(o.pricePaise),
  unit: o.unit,
  deliveryDays: o.deliveryDays,
});
const substitutionOut = (s: BoqSubstitution): z.infer<typeof SubstitutionDto> => ({
  id: s.id,
  rowNo: s.rowNo,
  fromVariantId: s.fromVariantId,
  toVariantId: s.toVariantId,
  differences: s.differences,
  acknowledged: s.acknowledged,
  aiNote: s.aiCallId !== null,
  approvedBy: s.approvedBy,
  approvedAt: s.approvedAt.toISOString(),
});
const viewOut = (v: SubstitutesView): z.infer<typeof ViewDto> => ({
  boqId: v.boq.id,
  rowNo: v.row.rowNo,
  enabled: v.enabled,
  notes: v.notes,
  quantity: v.quantity,
  current: {
    product: card(v.current.variant),
    offer: v.current.offer ? offerOut(v.current.offer) : null,
  },
  specApproval: v.specApproval,
  substitutes: v.substitutes.map((s) => ({
    product: card(s.variant),
    offer: offerOut(s.offer),
    differences: s.differences,
  })),
  history: v.history.map(substitutionOut),
});

export function registerSubstitutionRoutes(
  app: ZodApp,
  deps: { substitutions: BoqSubstitutions; settings: SettingsReader },
): void {
  const { substitutions, settings } = deps;
  /** A person's notes an hour, `commerce.assist.notes_per_hour` in force at the request. */
  const noteLimit = {
    max: () => settings.at(ASSIST_NOTES_PER_HOUR),
    timeWindow: '1 hour',
    keyGenerator: perPerson,
  };
  const placeOf = (p: { city: string; pincode?: string | undefined }) => ({
    city: p.city,
    pincode: p.pincode ?? null,
  });

  app.get(
    '/v1/boqs/:id/rows/:rowNo/substitutes',
    {
      // Each answer weighs up to a dozen buy boxes (alternatives.md §3).
      config: { ...USER, rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        operationId: 'boqRowSubstitutes',
        tags,
        params: RowParams,
        querystring: z.object(Place),
        /** §3.1: the plain view; 409 `ROW_NOT_MATCHED`. */
        response: { 200: ViewDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const { id, rowNo } = request.params;
        return viewOut(await substitutions.view(access, id, rowNo, placeOf(request.query)));
      }),
  );

  app.post(
    '/v1/boqs/:id/rows/:rowNo/substitutes/note',
    {
      config: { ...USER, rateLimit: noteLimit },
      schema: {
        operationId: 'boqRowSubstitutesNote',
        tags,
        params: RowParams,
        body: z.object(Place),
        /** A note with its sources, or `{ draft: null, reason }`; nothing is written (A6, A7). */
        response: { 200: NoteDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const { id, rowNo } = request.params;
        const note = await substitutions.note(
          access,
          id,
          rowNo,
          placeOf(request.body),
          // A5: the call and the reason, never the text.
          (callId, why, purpose) =>
            request.log.warn({ callId, why, purpose }, 'an AI note was not grounded'),
        );
        return noteOut(note);
      }),
  );

  app.post(
    '/v1/boqs/:id/rows/:rowNo/substitution',
    {
      // Each approval weighs the row's substitutes again, as the view does.
      config: { ...USER, rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perPerson } },
      schema: {
        operationId: 'approveBoqRowSubstitution',
        tags,
        params: RowParams,
        /**
         * §3.1: the buyer's approval. 409 `DIFFERENCES_CHANGED` (details: the differences now),
         * `SPEC_APPROVED`, `ROW_NOT_MATCHED`, `BOQ_CHANGED`; 422 `NOT_A_SUBSTITUTE`,
         * `AI_CALL_UNKNOWN`; 403 `SUBSTITUTIONS_OFF`.
         */
        body: z.object({
          ...Place,
          variantId: Id('var'),
          /** The keys of the differences the buyer saw and accepts. */
          acknowledged: z.array(z.string().max(80)).max(100),
          /** The note shown, when one was. */
          aiCallId: Id('aic').optional(),
        }),
        response: { 201: z.object({ substitution: SubstitutionDto }) },
      },
    },
    async (request, reply) =>
      withAccess(request, async (access) => {
        const { id, rowNo } = request.params;
        const { variantId, acknowledged, aiCallId } = request.body;
        const { substitution } = await substitutions.approve(
          access,
          id,
          rowNo,
          { ...placeOf(request.body), variantId, acknowledged, aiCallId },
          actorOf(request),
        );
        return reply.status(201).send({ substitution: substitutionOut(substitution) });
      }),
  );
}
