// Voice order drafts and support answers (docs/design/voice-support.md; plan TD-25). A
// transcript of what a person said, a draft of cart lines held to that transcript (V5, V7), the
// person's own confirmation of one line into their cart through the cart's own rule (V3), and an
// answer about their orders written only from those orders (V8, V9). The transcript, the draft
// and the answer write nothing but the gateway's call log (V2); the audio and the words are never
// stored (V13). Everything is off until a language's evaluation is recorded and the business
// switched the capability on (V1).
import type { AiDraftMeta, AiRefusal, AudioType, Transcription } from '@platform/ai';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { lt } from 'drizzle-orm';
import type { AiDrafts } from '../ai';
import type { SettingsReader } from '../settings';
import { noBoqPorts, type BoqPorts } from './boq-core';
import { CANDIDATE_AT, rank, wordsOf } from './boq-rules';
import type { BuyBoxService } from './buy-box';
import type { Cart, CartPlace } from './cart';
import type { Checkouts } from './checkouts';
import { checkGrounded, type Fact, type GroundedPoint, type Ungrounded } from './grounded-rules';
import type { Orders } from './orders';
import { commerceVoiceConfirmations, type VoiceConfirmation } from './schema-voice';
import {
  recentOrders,
  supportFacts,
  unheld,
  type Unheld,
  type SupportCheckout,
  type SupportOrder,
  type SupportRecord,
} from './support-facts';
import {
  FORBIDDEN_IN_ANSWERS,
  SUPPORT_ANSWER_PROMPT,
  VOICE_ORDER_DRAFT_PROMPT,
} from './voice-prompts';
import {
  checksFor,
  checkVoiceDraft,
  cutAtWord,
  unitDiffers,
  type HeardLine,
  type LineFlag,
  type VoiceCheck,
  type VoiceIntent,
  type VoiceLanguage,
  type VoiceSource,
  type VoiceUnit,
} from './voice-rules';
import {
  VOICE_ANSWER_POINTS,
  VOICE_AUDIO_INPUT,
  VOICE_CANDIDATES,
  VOICE_CHECK_ABOVE,
  VOICE_CHECK_SOUND_ALIKES,
  VOICE_CHECK_UNIT,
  VOICE_EVALUATED_LANGUAGES,
  VOICE_LANGUAGES_SPOKEN,
  VOICE_MAX_AUDIO_KB,
  VOICE_MAX_LINES,
  VOICE_MAX_TRANSCRIPT,
  VOICE_ORDER_DRAFTS,
  VOICE_RECORD_DAYS,
  VOICE_STALE_AFTER_HOURS,
  VOICE_SUPPORT_ANSWERS,
  VOICE_SUPPORT_DAYS,
  VOICE_SUPPORT_ORDERS,
} from './voice-settings';

const DAY_MS = 86_400_000;

/** Who asks: the person, and the business their session acts for (its settings apply). */
export interface VoiceCaller {
  customerId: string;
  orgId: string | null;
}

/** Why a capability is off for the caller: no language evaluated yet (V1), or its switch. */
export type VoiceOff = 'not_evaluated' | 'disabled';

export interface VoiceTerms {
  orderDrafts: { enabled: boolean; reason: VoiceOff | null };
  supportAnswers: { enabled: boolean; reason: VoiceOff | null };
  audio: { enabled: boolean; maxKb: number };
  languages: VoiceLanguage[];
  maxTranscriptChars: number;
  maxLines: number;
  checkQuantityAbove: number;
}

export interface VoiceCandidate {
  variantId: string;
  title: string;
  brand: string;
  sku: string;
  productSlug: string;
  /** The offer that wins at the person's place now; null when none sells there. */
  offer: { pricePaise: bigint; unit: string } | null;
  /** V6: the unit said is not the unit this product is sold in. */
  unitDiffers: boolean;
}

export interface DraftedLine extends HeardLine {
  candidates: VoiceCandidate[];
}

export type VoiceDraft =
  | {
      ok: true;
      lines: DraftedLine[];
      intents: VoiceIntent[];
      dropped: number;
      language: VoiceLanguage;
      meta: AiDraftMeta;
    }
  | { ok: false; reason: AiRefusal | VoiceOff | 'nothing_heard' };

export type VoiceTranscript =
  | { ok: true; text: string; language: VoiceLanguage }
  | { ok: false; reason: VoiceOff | 'unavailable' | 'failed' | 'empty' };

export interface ConfirmInput {
  callId: string;
  variantId: string;
  quantity: number;
  heardQuantity: number | null;
  heardUnit: VoiceUnit | null;
  unclear: boolean;
  source: VoiceSource;
  checked: boolean;
}

export interface AnswerPoint {
  text: string;
  cites: (Fact & { stale: boolean })[];
}

export interface SupportAnswered {
  answer: { points: AnswerPoint[]; meta: AiDraftMeta } | null;
  /** Why there is no answer; null when there is one. */
  reason: AiRefusal | VoiceOff | 'no_records' | 'unknown' | 'ungrounded' | null;
  /** The orders read: the plain view beside the answer, and its links (A7). */
  records: SupportRecord[];
  /** When the records were read. */
  asOf: Date;
  /** V11: the order a support request would be about, when exactly one was cited. */
  handoffOrderId: string | null;
}

export interface VoiceDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ai?: AiDrafts | undefined;
  /** Unset: every audio is answered `unavailable` and people type. */
  transcription?: Transcription | undefined;
  boq?: BoqPorts | undefined;
  buyBox: BuyBoxService;
  cart: Cart;
  checkouts: Pick<Checkouts, 'listForCustomer' | 'ordersOf'>;
  orders: Pick<Orders, 'listForCustomer'>;
  /** Network: sellers' names as customers see them, for the records' labels. */
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
}

const off = (code: string, message: string) => new AppError(code, 403, message);
/** What a draft's and an answer's calls are logged about (the gateway's `subjectRef`). */
const DRAFT_SUBJECT = 'voice_draft';
const ANSWER_SUBJECT = 'support_answer';

/** V10, V11: no answer, with the orders read and the order a request would be about. */
const noAnswer = (
  reason: SupportAnswered['reason'],
  records: SupportRecord[],
  asOf: Date,
): SupportAnswered => ({
  answer: null,
  reason,
  records,
  asOf,
  handoffOrderId: records.length === 1 ? records[0]!.id : null,
});

export function createVoice(deps: VoiceDeps) {
  const { db, clock, settings, ai, transcription, buyBox, cart } = deps;
  const boq = deps.boq ?? noBoqPorts;

  const scopeOf = (caller: VoiceCaller) => (caller.orgId ? `party:${caller.orgId}` : undefined);
  const orgKeyOf = (caller: VoiceCaller) => caller.orgId ?? `user:${caller.customerId}`;

  /** V1: the business's languages that passed their evaluation, most likely first. */
  function languagesOf(caller: VoiceCaller, at: Date): VoiceLanguage[] {
    const evaluated = settings.at(VOICE_EVALUATED_LANGUAGES, at);
    return settings
      .at(VOICE_LANGUAGES_SPOKEN, at, scopeOf(caller))
      .filter((language) => evaluated.includes(language));
  }

  function terms(caller: VoiceCaller, at = clock.now()): VoiceTerms {
    const scope = scopeOf(caller);
    const languages = languagesOf(caller, at);
    const capability = (enabled: boolean) => {
      const reason: VoiceOff | null =
        languages.length === 0 ? 'not_evaluated' : enabled ? null : 'disabled';
      return { enabled: reason === null, reason };
    };
    const orderDrafts = capability(settings.at(VOICE_ORDER_DRAFTS, at, scope));
    const supportAnswers = capability(settings.at(VOICE_SUPPORT_ANSWERS, at, scope));
    return {
      orderDrafts,
      supportAnswers,
      audio: {
        enabled:
          (orderDrafts.enabled || supportAnswers.enabled) &&
          transcription !== undefined &&
          settings.at(VOICE_AUDIO_INPUT, at, scope),
        maxKb: settings.at(VOICE_MAX_AUDIO_KB, at),
      },
      languages,
      maxTranscriptChars: settings.at(VOICE_MAX_TRANSCRIPT, at),
      maxLines: settings.at(VOICE_MAX_LINES, at, scope),
      checkQuantityAbove: settings.at(VOICE_CHECK_ABOVE, at, scope),
    };
  }

  /** The offer that wins for a variant at the place, as a candidate shows it. */
  async function offerOf(variantId: string, place: CartPlace, quantity: number) {
    const box = await buyBox.forVariant({ variantId, ...place, quantity });
    return box.winner
      ? { offerId: box.winner.offerId, pricePaise: box.winner.pricePaise, unit: box.winner.unit }
      : null;
  }

  /** V7: the products a line's words match, by the BOQ's rule; never the model's choice. */
  async function matched(
    lines: readonly HeardLine[],
    place: CartPlace,
    at: Date,
  ): Promise<DraftedLine[]> {
    const most = settings.at(VOICE_CANDIDATES, at);
    const found = await boq.candidates(lines.map((line) => wordsOf(line.words)));
    const out: DraftedLine[] = [];
    // A line at a time: a draft of many lines does not ask the buy box for all of them at once.
    for (const [index, line] of lines.entries()) {
      const best = rank({ item: line.words, size: null }, found[index] ?? [])
        .filter((scored) => scored.score >= CANDIDATE_AT)
        .slice(0, most);
      const candidates = await Promise.all(
        best.map(async ({ variant }): Promise<VoiceCandidate> => {
          const offer = await offerOf(variant.variantId, place, line.quantity ?? 1);
          return {
            variantId: variant.variantId,
            title: variant.title,
            brand: variant.brand,
            sku: variant.sku,
            productSlug: variant.productSlug,
            offer: offer && { pricePaise: offer.pricePaise, unit: offer.unit },
            unitDiffers: unitDiffers(line.unit, offer?.unit ?? null),
          };
        }),
      );
      const flags: LineFlag[] = candidates.length === 0 ? [...line.flags, 'no_match'] : line.flags;
      out.push({ ...line, flags, candidates });
    }
    return out;
  }

  const draftLimits = (caller: VoiceCaller, source: VoiceSource, at: Date) => ({
    maxLines: settings.at(VOICE_MAX_LINES, at, scopeOf(caller)),
    checkAbove: settings.at(VOICE_CHECK_ABOVE, at, scopeOf(caller)),
    soundAlikes: settings.at(VOICE_CHECK_SOUND_ALIKES, at, scopeOf(caller)),
    source,
  });

  /** The person's most recent orders, read as their own order pages read them (V8). */
  async function ordersOf(
    customerId: string,
    at: Date,
  ): Promise<{ orders: SupportOrder[]; checkouts: SupportCheckout[] }> {
    const max = settings.at(VOICE_SUPPORT_ORDERS, at);
    const [checkouts, project] = await Promise.all([
      deps.checkouts.listForCustomer(customerId),
      deps.orders.listForCustomer(customerId),
    ]);
    const recent = checkouts.slice(0, max);
    const shop = (await Promise.all(recent.map((c) => deps.checkouts.ordersOf(c.id)))).flat();
    const orders = recentOrders(
      [...shop, ...project].filter((o) => o.customerId === customerId),
      { max, days: settings.at(VOICE_SUPPORT_DAYS, at), now: at },
    );
    return { orders, checkouts: recent };
  }

  /** V6: what the person must have ticked for this line, as the settings stand now. */
  function checksOf(
    caller: VoiceCaller,
    input: ConfirmInput,
    sellingUnit: string,
    at: Date,
  ): VoiceCheck[] {
    const scope = scopeOf(caller);
    return checksFor(
      { ...input, unitDiffers: unitDiffers(input.heardUnit, sellingUnit) },
      {
        checkAbove: settings.at(VOICE_CHECK_ABOVE, at, scope),
        soundAlikes: settings.at(VOICE_CHECK_SOUND_ALIKES, at, scope),
        checkUnit: settings.at(VOICE_CHECK_UNIT, at, scope),
      },
    );
  }

  /** V9: the model's points held to the facts, or why there is no answer. */
  async function ask(
    caller: VoiceCaller,
    question: string,
    facts: readonly Fact[],
    at: Date,
  ): Promise<
    | { ok: true; points: GroundedPoint[]; meta: AiDraftMeta }
    | {
        ok: false;
        reason: NonNullable<SupportAnswered['reason']>;
        callId: string;
        why?: Ungrounded | Unheld;
      }
  > {
    if (!ai) return { ok: false, reason: 'disabled', callId: '' };
    const maxPoints = settings.at(VOICE_ANSWER_POINTS, at);
    const result = await ai.draft(
      SUPPORT_ANSWER_PROMPT,
      { question, facts: facts.map(({ key, text }) => ({ key, text })), maxPoints },
      { orgKey: orgKeyOf(caller), actorRef: caller.customerId, subjectRef: ANSWER_SUBJECT },
    );
    if (!result.ok) return { ok: false, reason: result.reason, callId: '' };
    const { callId } = result.meta;
    if (!result.draft.known || result.draft.points.length === 0) {
      return { ok: false, reason: 'unknown', callId };
    }
    const checked = checkGrounded({ points: result.draft.points }, facts, {
      maxPoints,
      forbidden: FORBIDDEN_IN_ANSWERS,
    });
    if (!checked.ok) return { ok: false, reason: 'ungrounded', callId, why: checked.why };
    const loose = checked.points.map(unheld).find((why) => why !== null);
    return loose
      ? { ok: false, reason: 'ungrounded', callId, why: loose }
      : { ok: true, points: checked.points, meta: result.meta };
  }

  return {
    /** §5: what is in force for the caller. */
    terms,

    /**
     * §2.1: the words heard in an audio, or why there are none. Nothing is stored and what was
     * said is never logged (V13).
     */
    async transcribe(
      caller: VoiceCaller,
      audio: { bytes: Uint8Array; contentType: AudioType },
      onFailure?: (provider: string) => void,
    ): Promise<VoiceTranscript> {
      const at = clock.now();
      const now = terms(caller, at);
      if (now.languages.length === 0) return { ok: false, reason: 'not_evaluated' };
      if (!now.orderDrafts.enabled && !now.supportAnswers.enabled) {
        return { ok: false, reason: 'disabled' };
      }
      if (!transcription) return { ok: false, reason: 'unavailable' };
      if (!now.audio.enabled) return { ok: false, reason: 'disabled' };
      if (audio.bytes.byteLength > now.audio.maxKb * 1024) {
        throw new AppError('AUDIO_TOO_LARGE', 413, `Send at most ${now.audio.maxKb} KB of audio.`);
      }
      try {
        const heard = await transcription.transcribe({
          audio: audio.bytes,
          contentType: audio.contentType,
          languages: now.languages,
        });
        const text = cutAtWord(heard.text, now.maxTranscriptChars);
        const language = now.languages.includes(heard.language)
          ? heard.language
          : now.languages[0]!;
        return text ? { ok: true, text, language } : { ok: false, reason: 'empty' };
      } catch {
        onFailure?.(transcription.name);
        return { ok: false, reason: 'failed' };
      }
    },

    /** §2.2: the draft of a transcript, held to it (V5, V7), or why there is none. */
    async draft(
      caller: VoiceCaller,
      input: { text: string; source: VoiceSource },
      place: CartPlace,
    ): Promise<VoiceDraft> {
      const at = clock.now();
      const now = terms(caller, at);
      if (!now.orderDrafts.enabled) return { ok: false, reason: now.orderDrafts.reason! };
      if (!ai) return { ok: false, reason: 'disabled' };
      const transcript = cutAtWord(input.text, now.maxTranscriptChars);
      const result = await ai.draft(
        VOICE_ORDER_DRAFT_PROMPT,
        { transcript, maxLines: now.maxLines },
        { orgKey: orgKeyOf(caller), actorRef: caller.customerId, subjectRef: DRAFT_SUBJECT },
      );
      if (!result.ok) return { ok: false, reason: result.reason };
      const checked = checkVoiceDraft(
        result.draft,
        transcript,
        draftLimits(caller, input.source, at),
      );
      if (checked.lines.length === 0 && checked.intents.length === 0) {
        return { ok: false, reason: 'nothing_heard' };
      }
      return {
        ok: true,
        lines: await matched(checked.lines, place, at),
        intents: checked.intents,
        dropped: checked.dropped,
        language: now.languages[0]!,
        meta: result.meta,
      };
    },

    /** §2.2: one line as the person edited it, matched again by rule. No model. */
    async matchLine(
      caller: VoiceCaller,
      input: { words: string; quantity: number | null; unit: VoiceUnit | null },
      place: CartPlace,
    ): Promise<DraftedLine> {
      const at = clock.now();
      if (!terms(caller, at).orderDrafts.enabled) {
        throw off('VOICE_OFF', 'Voice order drafts are not switched on.');
      }
      // The person's own figure: checked for its size only, when they confirm.
      const limits = draftLimits(caller, 'typed', at);
      const flags: LineFlag[] =
        input.quantity === null
          ? ['quantity_not_heard']
          : input.quantity > limits.checkAbove
            ? ['quantity_large']
            : [];
      const line: HeardLine = { lineNo: 1, ...input, flags, soundsLike: null };
      return (await matched([line], place, at))[0]!;
    },

    /**
     * §2.3 (V3, V6): the person confirms one line into their own cart. The draft's call must be
     * theirs; what must be checked is worked out again here; the cart's own rule sets the line.
     */
    async confirm(
      caller: VoiceCaller,
      input: ConfirmInput,
      place: CartPlace,
    ): Promise<VoiceConfirmation> {
      const at = clock.now();
      const now = terms(caller, at);
      if (!now.orderDrafts.enabled)
        throw off('VOICE_OFF', 'Voice order drafts are not switched on.');
      const call = await ai?.draftedCall(
        input.callId,
        VOICE_ORDER_DRAFT_PROMPT.purpose,
        caller.customerId,
        DRAFT_SUBJECT,
      );
      if (!call) throw new AppError('AI_CALL_UNKNOWN', 422, 'That draft was not written for you.');
      const offer = await offerOf(input.variantId, place, input.quantity);
      if (!offer) throw new AppError('NOT_OFFERED', 422, 'No seller offers this item there now.');
      const checks = checksOf(caller, input, offer.unit, at);
      if (checks.length > 0 && !input.checked) {
        throw new AppError('VOICE_LINE_UNCHECKED', 409, 'Check this line again before adding it.', {
          checks,
        });
      }
      return db.transaction(async (tx) => {
        const { lineId } = await cart.set(
          caller.customerId,
          { variantId: input.variantId, quantity: input.quantity, offerId: offer.offerId },
          place,
          tx,
        );
        const [row] = await tx
          .insert(commerceVoiceConfirmations)
          .values({
            id: newId('vcf'),
            customerId: caller.customerId,
            buyerOrgId: caller.orgId,
            source: input.source,
            language: now.languages[0]!,
            variantId: input.variantId,
            cartLineId: lineId,
            heardQuantity: input.heardQuantity,
            quantity: input.quantity,
            heardUnit: input.heardUnit,
            sellingUnit: offer.unit,
            checks,
            aiCallId: input.callId,
            aiModel: call.model,
            aiPromptVersion: call.promptVersion,
            confirmedAt: at,
          })
          .returning();
        return row!;
      });
    },

    /**
     * §3 (V8 to V10): an answer to the person's question from their own orders, each point
     * citing them; or why there is none. The orders read are answered either way. Writes nothing.
     */
    async answer(
      caller: VoiceCaller,
      question: string,
      onUngrounded?: (callId: string, why: Ungrounded | Unheld) => void,
    ): Promise<SupportAnswered> {
      const at = clock.now();
      const now = terms(caller, at);
      if (!now.supportAnswers.enabled) return noAnswer(now.supportAnswers.reason, [], at);
      const read = await ordersOf(caller.customerId, at);
      if (read.orders.length === 0) return noAnswer('no_records', [], at);
      const names = await deps.names([...new Set(read.orders.map((o) => o.sellerOrgId))]);
      const { records, facts, staleIds } = supportFacts(read.orders, read.checkouts, names, {
        staleAfterHours: settings.at(VOICE_STALE_AFTER_HOURS, at),
        now: at,
      });
      const asked = await ask(caller, cutAtWord(question, now.maxTranscriptChars), facts, at);
      if (!asked.ok) {
        if (asked.why) onUngrounded?.(asked.callId, asked.why);
        return noAnswer(asked.reason, records, at);
      }
      const points = asked.points.map((point) => ({
        text: point.text,
        cites: point.cites.map((fact) => ({
          ...fact,
          stale: fact.source.kind === 'order' && staleIds.has(fact.source.id ?? ''),
        })),
      }));
      const cited = new Set(
        points.flatMap((p) =>
          p.cites.flatMap((c) => (c.source.kind === 'order' ? [c.source.id] : [])),
        ),
      );
      return {
        answer: { points, meta: asked.meta },
        reason: null,
        records,
        asOf: at,
        handoffOrderId: cited.size === 1 ? [...cited][0]! : null,
      };
    },

    /** §4: confirmations older than the retention in force are deleted. */
    async sweep(): Promise<number> {
      const at = clock.now();
      const before = new Date(at.getTime() - settings.at(VOICE_RECORD_DAYS, at) * DAY_MS);
      const gone = await db
        .delete(commerceVoiceConfirmations)
        .where(lt(commerceVoiceConfirmations.confirmedAt, before))
        .returning({ id: commerceVoiceConfirmations.id });
      return gone.length;
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
