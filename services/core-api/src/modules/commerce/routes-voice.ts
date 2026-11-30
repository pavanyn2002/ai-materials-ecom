// Voice order drafts and support answers over HTTP (docs/design/voice-support.md §5; plan
// TD-25). Every route is the signed-in person's own, as the cart's and their orders' routes are:
// the cart confirmed into and the orders answered from are those of the session's user, never of
// an id in a body. The session's active organisation only chooses whose settings apply. The
// transcript, the draft, the line match and the answer write nothing; the confirmation is the
// person's own act, one line a request (V3).
import { AUDIO_TYPES } from '@platform/ai';
import { requirePrincipal } from '@platform/authz';
import { type FastifyRequest, Paise, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { Id, When } from './dto';
import { FACT_SOURCE_KINDS } from './grounded-rules';
import { ORDER_KINDS, ORDER_STATUSES } from './rules';
import type { DraftedLine, SupportAnswered, Voice, VoiceCaller } from './voice';
import {
  LINE_FLAGS,
  QUANTITY_CEILING,
  TRANSCRIPT_CEILING,
  VOICE_CHECKS,
  VOICE_INTENTS,
  VOICE_LANGUAGES,
  VOICE_SOURCES,
  VOICE_UNITS,
  WORDS_MAX,
} from './voice-rules';
import {
  AUDIO_KB_CEILING,
  VOICE_ANSWERS_PER_HOUR,
  VOICE_CONFIRMS_PER_HOUR,
  VOICE_DRAFTS_PER_HOUR,
  VOICE_TRANSCRIPTS_PER_HOUR,
} from './voice-settings';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['voice'];
/** Base64 writes three bytes as four characters. */
const AUDIO_CHARS_CEILING = Math.ceil((AUDIO_KB_CEILING * 1024 * 4) / 3) + 4;
const AI_REASONS = ['disabled', 'quota', 'refused', 'invalid_output', 'failed'] as const;

const perPerson = (bucket: string) => (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal
    ? `voice-${bucket}:${request.principal.userId}`
    : request.ip;

/** Who asks, and the business their session acts for (its settings apply). */
function callerOf(request: FastifyRequest): VoiceCaller {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'For signed-in people.');
  return { customerId: principal.userId, orgId: principal.activeOrg?.id ?? null };
}

const Place = {
  city: z.string().trim().min(2).max(100),
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/, 'six digits')
    .optional(),
};
const placeOf = (body: { city: string; pincode?: string | undefined }) => ({
  city: body.city,
  pincode: body.pincode ?? null,
});
const Quantity = z.number().int().min(1).max(QUANTITY_CEILING);
const Said = z.string().trim().min(2).max(TRANSCRIPT_CEILING);

const Capability = z.object({
  enabled: z.boolean(),
  /** Why it is off: no language evaluated yet (V1), or its switch. */
  reason: z.enum(['not_evaluated', 'disabled']).nullable(),
});
const TermsDto = z.object({
  orderDrafts: Capability,
  supportAnswers: Capability,
  audio: z.object({ enabled: z.boolean(), maxKb: z.number().int() }),
  languages: z.array(z.enum(VOICE_LANGUAGES)),
  maxTranscriptChars: z.number().int(),
  maxLines: z.number().int(),
  checkQuantityAbove: z.number().int(),
});

const TranscriptDto = z.union([
  z.object({ transcript: z.object({ text: z.string(), language: z.enum(VOICE_LANGUAGES) }) }),
  z.object({
    transcript: z.null(),
    reason: z.enum(['not_evaluated', 'disabled', 'unavailable', 'failed', 'empty']),
  }),
]);

const LineDto = z.object({
  lineNo: z.number().int(),
  /** The product in the person's own words (V7). */
  words: z.string(),
  /** The count they said; null when none was heard, never guessed (V5). */
  quantity: z.number().int().nullable(),
  unit: z.enum(VOICE_UNITS).nullable(),
  flags: z.array(z.enum(LINE_FLAGS)),
  /** The figure the quantity is mistaken for by ear, when flagged so. */
  soundsLike: z.number().int().nullable(),
  /** Catalogue products the words match, by rule; the person chooses. */
  candidates: z.array(
    z.object({
      variantId: z.string(),
      title: z.string(),
      brand: z.string(),
      sku: z.string(),
      productSlug: z.string(),
      /** The winning offer at the person's place: per unit before GST, and the unit sold. */
      offer: z.object({ pricePaise: Paise, unit: z.string() }).nullable(),
      unitDiffers: z.boolean(),
    }),
  ),
});
const lineOut = (line: DraftedLine): z.infer<typeof LineDto> => ({
  ...line,
  candidates: line.candidates.map((c) => ({
    ...c,
    offer: c.offer && { pricePaise: String(c.offer.pricePaise), unit: c.offer.unit },
  })),
});

const Meta = z.object({
  aiGenerated: z.literal(true),
  purpose: z.string(),
  promptVersion: z.string(),
  model: z.string(),
  callId: z.string(),
});
const DraftDto = z.union([
  z.object({
    draft: z.object({
      lines: z.array(LineDto),
      /** V4: what else was asked for; each a link on the page, never an action. */
      intents: z.array(z.enum(VOICE_INTENTS)),
      /** Lines the AI wrote that the person did not say, left out. */
      dropped: z.number().int(),
      language: z.enum(VOICE_LANGUAGES),
    }),
    meta: Meta,
  }),
  z.object({
    draft: z.null(),
    reason: z.enum([...AI_REASONS, 'not_evaluated', 'nothing_heard']),
  }),
]);

const ConfirmBody = z.object({
  /** The draft the line came from. */
  callId: Id('aic'),
  variantId: Id('var'),
  /** The quantity as the person left it. */
  quantity: Quantity,
  /** What the draft heard, as the page holds it; null when it heard none. */
  heardQuantity: Quantity.nullish(),
  heardUnit: z.enum(VOICE_UNITS).nullish(),
  /** The draft marked the quantity unclear. */
  unclear: z.boolean().optional(),
  source: z.enum(VOICE_SOURCES),
  /** V6: the person ticked that they checked the quantity and the unit. */
  checked: z.boolean(),
  ...Place,
});
const ConfirmationDto = z.object({
  id: z.string(),
  variantId: z.string(),
  cartLineId: z.string(),
  quantity: z.number().int(),
  sellingUnit: z.string().nullable(),
  checks: z.array(z.enum(VOICE_CHECKS)),
  confirmedAt: When,
});

const RecordDto = z.object({
  id: z.string(),
  kind: z.enum(ORDER_KINDS),
  /** A shop order's page is its checkout's. */
  checkoutId: z.string().nullable(),
  label: z.string(),
  status: z.enum(ORDER_STATUSES),
  placedAt: When,
  /** When the record last changed. */
  at: When,
  /** V10: in progress and unchanged for longer than the limit. */
  stale: z.boolean(),
});
const AnswerDto = z.object({
  answer: z
    .object({
      points: z.array(
        z.object({
          text: z.string(),
          cites: z.array(
            z.object({
              key: z.string(),
              text: z.string(),
              source: z.object({
                kind: z.enum(FACT_SOURCE_KINDS),
                id: z.string().nullable(),
                label: z.string(),
                at: When.nullable(),
              }),
              stale: z.boolean(),
            }),
          ),
        }),
      ),
      meta: Meta,
    })
    .nullable(),
  /** Why there is no answer (V10); null when there is one. */
  reason: z
    .enum([...AI_REASONS, 'not_evaluated', 'no_records', 'unknown', 'ungrounded'])
    .nullable(),
  /** The orders read: the plain view, and the links. */
  records: z.array(RecordDto),
  asOf: When,
  /** V11: a person at Support is always offered; the order a request would be about, if one. */
  handoff: z.object({ orderId: z.string().nullable() }),
});

function answerOut(answered: SupportAnswered): z.infer<typeof AnswerDto> {
  return {
    answer: answered.answer && {
      meta: answered.answer.meta,
      points: answered.answer.points.map((point) => ({
        text: point.text,
        cites: point.cites.map((c) => ({
          key: c.key,
          text: c.text,
          source: { ...c.source, at: c.source.at?.toISOString() ?? null },
          stale: c.stale,
        })),
      })),
    },
    reason: answered.reason,
    records: answered.records.map((r) => ({
      ...r,
      placedAt: r.placedAt.toISOString(),
      at: r.at.toISOString(),
    })),
    asOf: answered.asOf.toISOString(),
    handoff: { orderId: answered.handoffOrderId },
  };
}

export function registerVoiceRoutes(
  app: ZodApp,
  deps: { voice: Voice; settings: SettingsReader },
): void {
  const { voice, settings } = deps;
  const limit = (bucket: string, max: () => number) => ({
    max,
    timeWindow: '1 hour',
    keyGenerator: perPerson(bucket),
  });
  const drafts = limit('drafts', () => settings.at(VOICE_DRAFTS_PER_HOUR));
  const confirms = limit('confirms', () => settings.at(VOICE_CONFIRMS_PER_HOUR));

  app.get(
    '/v1/voice',
    {
      config: USER,
      schema: { operationId: 'voiceTerms', tags, response: { 200: TermsDto } },
    },
    async (request) => voice.terms(callerOf(request)),
  );

  app.post(
    '/v1/voice/transcripts',
    {
      config: {
        ...USER,
        rateLimit: limit('transcripts', () => settings.at(VOICE_TRANSCRIPTS_PER_HOUR)),
      },
      bodyLimit: AUDIO_CHARS_CEILING + 4_096,
      schema: {
        operationId: 'transcribeVoice',
        tags,
        /** The audio, base64. Never stored (V13). 413 `AUDIO_TOO_LARGE`. */
        body: z.object({
          audio: z
            .string()
            .min(4)
            .max(AUDIO_CHARS_CEILING)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64'),
          contentType: z.enum(AUDIO_TYPES),
        }),
        response: { 200: TranscriptDto },
      },
    },
    async (request) => {
      const heard = await voice.transcribe(
        callerOf(request),
        {
          bytes: new Uint8Array(Buffer.from(request.body.audio, 'base64')),
          contentType: request.body.contentType,
        },
        // What was said is never logged: the provider's name only.
        (provider) => request.log.warn({ provider }, 'a voice transcription failed'),
      );
      return heard.ok
        ? { transcript: { text: heard.text, language: heard.language } }
        : { transcript: null, reason: heard.reason };
    },
  );

  app.post(
    '/v1/voice/order-drafts',
    {
      config: { ...USER, rateLimit: drafts },
      schema: {
        operationId: 'draftVoiceOrder',
        tags,
        /** The transcript as the person left it. Nothing is written (V2). */
        body: z.object({ text: Said, source: z.enum(VOICE_SOURCES), ...Place }),
        response: { 200: DraftDto },
      },
    },
    async (request) => {
      const { text, source } = request.body;
      const draft = await voice.draft(callerOf(request), { text, source }, placeOf(request.body));
      if (!draft.ok) return { draft: null, reason: draft.reason };
      const { lines, intents, dropped, language, meta } = draft;
      return { draft: { lines: lines.map(lineOut), intents, dropped, language }, meta };
    },
  );

  app.post(
    '/v1/voice/order-drafts/lines',
    {
      config: { ...USER, rateLimit: confirms },
      schema: {
        operationId: 'matchVoiceOrderLine',
        tags,
        /** A line as the person edited it, matched again by rule. No AI. 403 `VOICE_OFF`. */
        body: z.object({
          words: z.string().trim().min(2).max(WORDS_MAX),
          quantity: Quantity.nullish(),
          unit: z.enum(VOICE_UNITS).nullish(),
          ...Place,
        }),
        response: { 200: z.object({ line: LineDto }) },
      },
    },
    async (request) => {
      const { words, quantity, unit } = request.body;
      const line = await voice.matchLine(
        callerOf(request),
        { words, quantity: quantity ?? null, unit: unit ?? null },
        placeOf(request.body),
      );
      return { line: lineOut(line) };
    },
  );

  app.post(
    '/v1/voice/order-drafts/confirm',
    {
      config: { ...USER, rateLimit: confirms },
      schema: {
        operationId: 'confirmVoiceOrderLine',
        tags,
        /**
         * V3: one line into the person's own cart, as `PUT /v1/cart/lines/{variantId}` sets it.
         * 409 `VOICE_LINE_UNCHECKED` (with `checks`); 403 `VOICE_OFF`; 422 `AI_CALL_UNKNOWN`,
         * `NOT_OFFERED`, and the cart's own refusals.
         */
        body: ConfirmBody,
        response: { 200: z.object({ confirmation: ConfirmationDto }) },
      },
    },
    async (request) => {
      const body = request.body;
      const row = await voice.confirm(
        callerOf(request),
        {
          callId: body.callId,
          variantId: body.variantId,
          quantity: body.quantity,
          heardQuantity: body.heardQuantity ?? null,
          heardUnit: body.heardUnit ?? null,
          unclear: body.unclear ?? false,
          source: body.source,
          checked: body.checked,
        },
        placeOf(body),
      );
      return {
        confirmation: {
          id: row.id,
          variantId: row.variantId,
          cartLineId: row.cartLineId,
          quantity: row.quantity,
          sellingUnit: row.sellingUnit,
          checks: row.checks,
          confirmedAt: row.confirmedAt.toISOString(),
        },
      };
    },
  );

  app.post(
    '/v1/voice/support-answers',
    {
      config: {
        ...USER,
        rateLimit: limit('answers', () => settings.at(VOICE_ANSWERS_PER_HOUR)),
      },
      schema: {
        operationId: 'answerSupportQuestion',
        tags,
        /** A question about the person's own orders (V8). Nothing is written. */
        body: z.object({ question: Said }),
        response: { 200: AnswerDto },
      },
    },
    async (request) =>
      answerOut(
        await voice.answer(callerOf(request), request.body.question, (callId, why) =>
          request.log.warn({ callId, why }, 'a support answer was not grounded'),
        ),
      ),
  );
}
