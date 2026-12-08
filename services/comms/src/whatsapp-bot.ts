// The WhatsApp flows' state and effects (docs/design/whatsapp-onboarding.md §3.1, §6): a flow moves
// in the transaction that records the customer's message (W5), its replies go out after, the
// enquiry publishes its event, and an application is handed over to core-api by a job, so the
// webhook answers at once. Legal name, PAN and GSTIN are sealed on the flow and erased when it ends
// (W4); nothing here is logged with them.
import { ConversationEnquiryCompletedV1, appLink, type AppDomains } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { newId, stateMachine, type Clock, type Edition } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or } from 'drizzle-orm';
import { textNow, type LiveText } from './brand';
import {
  conversationMessages,
  conversations,
  whatsappFlows,
  type FlowKind,
  type FlowStatus,
} from './db/schema';
import type { MessagingProvider } from './providers';
import type { Sealer } from './seal';
import {
  advance,
  asText,
  commandOf,
  DOCUMENT_TYPES,
  entryOf,
  FREE_TEXT_STEPS,
  menu,
  REPLIES,
  start,
  type Answers,
  type Choice,
  type FlowContext,
  type FlowInput,
  type FlowState,
  type Prompt,
  type Secrets,
  type Step,
} from './whatsapp-flows';

type Conversation = typeof conversations.$inferSelect;
type FlowRow = typeof whatsappFlows.$inferSelect;

/** An application's answers as core-api's draft takes them (whatsapp-onboarding.md §4). */
export interface DraftPayload {
  kind: 'vendor' | 'seller' | 'trade_buyer';
  phone: string;
  conversationRef: string;
  /** The flow: saved again by a retried hand-over, the draft keeps its documents. */
  flowRef: string;
  displayName: string;
  legalName: string;
  businessType: NonNullable<Answers['businessType']>;
  gstClassification: 'registered' | 'unregistered';
  pan: string;
  gstin: string | null;
  trades: string[];
  servicePincodes: string[];
  profession: NonNullable<Answers['profession']> | null;
}

/** core-api's drafts, through Comms' service client (§6.2). */
export interface OnboardingPort {
  saveDraft(input: DraftPayload): Promise<{ id: string }>;
  /** `refused`: core-api or Media would not take this file (type, size, full); the rest go on. */
  addDocument(
    draftId: string,
    document: { sourceRef: string; contentType: DocumentType; dataBase64: string },
  ): Promise<'added' | 'refused'>;
  handover(draftId: string): Promise<{ token: string }>;
  /** The flow ended without its link: core-api discards the draft unless its person claimed it. */
  discard(draftId: string): Promise<void>;
}

/** A file type a draft document may have (Media's `kyc_document`). */
type DocumentType = (typeof DOCUMENT_TYPES)[number];
const isDocumentType = (type: string): type is DocumentType =>
  (DOCUMENT_TYPES as readonly string[]).includes(type);

/** Catalogue's active services and Network's active trades (§6.2). */
export interface CataloguePort {
  services(): Promise<Choice[]>;
  trades(): Promise<Choice[]>;
}

export const FLOW = stateMachine<FlowStatus>('whatsapp flow', {
  active: ['completed', 'handing_over', 'escalated', 'abandoned', 'expired'],
  // STOP while the link is being prepared ends it too (§3.1); the job checks again under its lock.
  handing_over: ['handed_over', 'failed', 'abandoned'],
  completed: [],
  handed_over: [],
  escalated: [],
  abandoned: [],
  expired: [],
  failed: [],
});

/** Meta's window, and how long a flow waits for an answer (§3.1). */
export const IDLE_MS = 24 * 60 * 60_000;
export const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 30_000;
/**
 * A hand-over being worked is left alone this long, then tried again: longer than all its calls
 * can take (core-api's 60-second timeout for the draft, four documents and the link, the
 * provider's downloads and the message).
 */
const LEASE_MS = 15 * 60_000;
/** A draft left at core-api by an ended flow is discarded; tried again this much later. */
const DISCARD_RETRY_MS = 5 * 60_000;
const CATALOGUE_TTL_MS = 5 * 60_000;
const JOB_BATCH = 10;
const SWEEP_BATCH = 500;
/** Media's `kyc_document` limit: a larger file is skipped, not sent. */
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const OPEN: FlowStatus[] = ['active', 'handing_over'];
const ENDED: FlowStatus[] = [
  'completed',
  'handed_over',
  'escalated',
  'abandoned',
  'expired',
  'failed',
];

const PARTY_KIND: Record<Exclude<FlowKind, 'enquiry'>, DraftPayload['kind']> = {
  vendor: 'vendor',
  seller: 'seller',
  trade: 'trade_buyer',
};

/** The 24-hour window closed before the link could be sent (M5). */
class WindowClosed extends Error {
  constructor() {
    super('the WhatsApp window closed before the link was sent');
  }
}

/** What a flow did with a message: whether it was the flow's, the replies, the inbox's text. */
export interface Taken {
  consumed: boolean;
  replies: Prompt[];
  stored?: string | undefined;
}

export function createWhatsappBot(deps: {
  db: Db;
  clock: Clock;
  sealer: Sealer;
  /** The WhatsApp provider; without it the flows are off. */
  provider: MessagingProvider;
  /** core-api's drafts; without it applications stay `handing_over` and are retried. */
  onboarding?: OnboardingPort | undefined;
  catalogue?: CataloguePort | undefined;
  domains: AppDomains;
  brandName: LiveText;
  logger?: Logger | false | undefined;
  /** The edition (editions.md E-D9): the sign-ups it offers. The default edition when not given. */
  edition?: Edition | undefined;
}) {
  const { db, clock, sealer, provider } = deps;
  const cache = { at: 0, services: [] as Choice[], trades: [] as Choice[] };

  const secretsOf = (row: FlowRow): Secrets =>
    row.secretsEnc ? (JSON.parse(sealer.open(row.secretsEnc)) as Secrets) : {};
  const sealSecrets = (secrets: Secrets) =>
    Object.keys(secrets).length > 0 ? sealer.seal(JSON.stringify(secrets)) : null;
  const stateOf = (row: FlowRow): FlowState => ({
    kind: row.kind,
    step: row.step as Step,
    answers: row.answers as Answers,
    secrets: secretsOf(row),
  });

  const audit = (tx: Tx, row: Pick<FlowRow, 'id' | 'kind' | 'step'>, action: string) =>
    writeAudit(
      tx,
      {
        actor: { type: 'system' },
        action: `comms.whatsapp_flow.${action}`,
        aggregate: { type: 'whatsapp_flow', id: row.id },
        // The kind and the step: never an answer (W4).
        after: { kind: row.kind, step: row.step },
      },
      clock,
    );

  /** Moves a flow on; an ended flow keeps no answers or secrets. */
  async function move(tx: Tx, row: FlowRow, to: FlowStatus, set: Partial<FlowRow> = {}) {
    FLOW.assert(row.status, to);
    const erase = ENDED.includes(to) ? { answers: {}, secretsEnc: null } : {};
    await tx
      .update(whatsappFlows)
      .set({ ...set, ...erase, status: to, updatedAt: clock.now() })
      .where(eq(whatsappFlows.id, row.id));
    await audit(tx, { ...row, step: set.step ?? row.step }, to);
  }

  /** The enquiry's answers published for the CRM (§5); then the flow ends. */
  async function complete(tx: Tx, row: FlowRow, answers: Answers) {
    await enqueueEvent(
      tx,
      ConversationEnquiryCompletedV1,
      {
        data: {
          conversationId: row.conversationId,
          flowId: row.id,
          serviceCode: answers.serviceCode ?? null,
          propertyType: answers.propertyType!,
          pincode: answers.pincode!,
          budgetBand: answers.budgetBand!,
        },
        producer: 'comms',
      },
      clock,
    );
    await move(tx, row, 'completed');
  }

  async function begin(tx: Tx, conversation: Conversation, kind: FlowKind, ctx: FlowContext) {
    const { state, reply } = start(kind, ctx);
    const now = clock.now();
    const row = {
      id: newId('wfl'),
      conversationId: conversation.id,
      kind,
      status: 'active' as const,
      step: state.step,
      answers: {},
      lastInputAt: now,
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(whatsappFlows).values(row);
    await audit(tx, row, 'started');
    return reply;
  }

  /**
   * Sends one reply on the thread and records it as the bot's; `strict` throws on failure. The
   * inbox keeps `kept` when given (a link's token stays the customer's alone, W3).
   */
  async function send(conversation: Conversation, reply: Prompt, strict = false, kept?: string) {
    const id = newId('cmg');
    let providerMessageId: string | null = null;
    try {
      ({ providerMessageId } = await provider.sendSession({
        to: sealer.open(conversation.phoneEnc!),
        text: reply.text,
        idempotencyKey: id,
        ...(reply.options && reply.options.length > 0 ? { options: reply.options } : {}),
      }));
    } catch (error) {
      if (strict) throw error;
      if (deps.logger) deps.logger.warn({ conversationId: conversation.id }, 'bot reply failed');
    }
    const now = clock.now();
    await db.transaction(async (tx) => {
      await tx.insert(conversationMessages).values({
        id,
        conversationId: conversation.id,
        direction: 'out',
        body: (kept ?? asText(reply)).slice(0, 4096),
        provider: provider.name,
        providerMessageId,
        status: providerMessageId ? 'sent' : 'failed',
        authorKind: 'bot',
        createdAt: now,
      });
      await tx
        .update(conversations)
        .set({ lastMessageAt: now, updatedAt: now })
        .where(eq(conversations.id, conversation.id));
    });
  }

  return {
    /** Services and trades for the lists, kept 5 minutes; none while core-api cannot answer. */
    async context(): Promise<FlowContext> {
      const now = clock.now().getTime();
      if (deps.catalogue && now - cache.at >= CATALOGUE_TTL_MS) {
        const [services, trades] = await Promise.allSettled([
          deps.catalogue.services(),
          deps.catalogue.trades(),
        ]);
        if (services.status === 'fulfilled') cache.services = services.value;
        if (trades.status === 'fulfilled') cache.trades = trades.value;
        // A failed read is tried again on the next message, not in 5 minutes.
        if (services.status === 'fulfilled' && trades.status === 'fulfilled') cache.at = now;
      }
      return {
        brand: textNow(deps.brandName),
        services: cache.services,
        trades: cache.trades,
        edition: deps.edition,
      };
    },

    /**
     * In the transaction that records the customer's message (W5): whether a flow takes it, what
     * to answer, and what the inbox keeps of it. A message no flow takes goes on as before.
     */
    async take(
      tx: Tx,
      conversation: Conversation,
      input: FlowInput,
      ctx: FlowContext,
    ): Promise<Taken> {
      const now = clock.now();
      let [row] = await tx
        .select()
        .from(whatsappFlows)
        .where(
          and(
            eq(whatsappFlows.conversationId, conversation.id),
            inArray(whatsappFlows.status, OPEN),
          ),
        )
        .for('update');
      if (row?.status === 'active' && now.getTime() - row.lastInputAt.getTime() >= IDLE_MS) {
        await move(tx, row, 'expired');
        row = undefined;
      }
      const command = input.keyword === 'stop' ? 'stop' : commandOf(input);
      const entry = entryOf(input, ctx.edition);

      if (row?.status === 'handing_over') {
        if (command === 'stop') {
          // A draft already at core-api is discarded by the job (`discardDue`).
          await move(tx, row, 'abandoned', { nextAttemptAt: row.draftRef ? now : null });
          return { consumed: true, replies: [{ text: REPLIES.stopped }] };
        }
        return { consumed: command !== 'human', replies: [{ text: REPLIES.onItsWay }] };
      }
      if (row) {
        if (command === 'stop') {
          await move(tx, row, 'abandoned');
          return { consumed: true, replies: [{ text: REPLIES.stopped }] };
        }
        if (command === 'human') {
          await move(tx, row, 'escalated');
          // The message goes to the inbox and the CRM as any other (§3.1).
          return { consumed: false, replies: [{ text: REPLIES.human }] };
        }
        // Another flow chosen from the menu, or its entry word typed where the question is not
        // a name (§3.1: "VENDOR" as a business name stays a name).
        const restart =
          entry !== null &&
          entry !== 'menu' &&
          (Boolean(input.replyId) || (entry !== row.kind && !FREE_TEXT_STEPS.includes(row.step)));
        if (command === 'menu' || restart) {
          // The menu, or another flow chosen from it, replaces this one.
          await move(tx, row, 'abandoned');
          const reply =
            entry && entry !== 'menu' ? await begin(tx, conversation, entry, ctx) : menu(ctx);
          return { consumed: true, replies: [reply] };
        }
        const step = advance(stateOf(row), input, ctx);
        const set = {
          step: step.state.step,
          answers: step.state.answers,
          secretsEnc: sealSecrets(step.state.secrets),
          lastInputAt: now,
          updatedAt: now,
        };
        if (!step.done) {
          await tx.update(whatsappFlows).set(set).where(eq(whatsappFlows.id, row.id));
        } else if (row.kind === 'enquiry') {
          await complete(tx, row, step.state.answers);
        } else {
          await move(tx, row, 'handing_over', { ...set, attempts: 0, nextAttemptAt: now });
        }
        return { consumed: true, replies: [step.reply], stored: step.stored };
      }

      // MC4: a consent keyword with no flow open is the inbox's, not the menu's.
      if (input.keyword) return { consumed: false, replies: [] };
      if (entry === 'menu') return { consumed: true, replies: [menu(ctx)] };
      if (entry) return { consumed: true, replies: [await begin(tx, conversation, entry, ctx)] };
      // "Talk to a person" from the menu: answered, and on to presales.
      if (command === 'human') return { consumed: false, replies: [{ text: REPLIES.human }] };
      return { consumed: false, replies: [] };
    },

    /** After the message's transaction: the flow's replies on the thread. */
    say: (conversation: Conversation, reply: Prompt) => send(conversation, reply),

    /** The job: drafts left at core-api by flows that ended without their link are discarded. */
    async discardDue(): Promise<number> {
      const now = clock.now();
      const due = await db
        .select()
        .from(whatsappFlows)
        .where(
          and(
            inArray(whatsappFlows.status, ['abandoned', 'failed']),
            isNotNull(whatsappFlows.draftRef),
            lte(whatsappFlows.nextAttemptAt, now),
          ),
        )
        .limit(JOB_BATCH);
      let done = 0;
      for (const flow of due) {
        // Claimed first, so of two instances only one asks core-api: the claim sets the retry
        // time, which a discard that goes through clears.
        const [claimed] = await db
          .update(whatsappFlows)
          .set({ nextAttemptAt: new Date(now.getTime() + DISCARD_RETRY_MS), updatedAt: now })
          .where(and(eq(whatsappFlows.id, flow.id), lte(whatsappFlows.nextAttemptAt, now)))
          .returning({ id: whatsappFlows.id });
        if (!claimed) continue;
        try {
          if (!deps.onboarding) throw new Error('core-api drafts are not configured');
          await deps.onboarding.discard(flow.draftRef!);
          done += 1;
        } catch {
          continue;
        }
        await db
          .update(whatsappFlows)
          .set({ nextAttemptAt: null, updatedAt: clock.now() })
          .where(eq(whatsappFlows.id, flow.id));
      }
      return done;
    },

    /** The job (§6.2): applications handed over to core-api and their links sent. */
    async handOverDue(): Promise<number> {
      const now = clock.now();
      const claimed = await db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(whatsappFlows)
          .where(
            and(
              eq(whatsappFlows.status, 'handing_over'),
              or(isNull(whatsappFlows.nextAttemptAt), lte(whatsappFlows.nextAttemptAt, now)),
            ),
          )
          .orderBy(asc(whatsappFlows.updatedAt))
          .limit(JOB_BATCH)
          .for('update', { skipLocked: true });
        for (const flow of due) {
          await tx
            .update(whatsappFlows)
            .set({
              attempts: flow.attempts + 1,
              nextAttemptAt: new Date(now.getTime() + LEASE_MS),
            })
            .where(eq(whatsappFlows.id, flow.id));
        }
        return due.map((flow) => ({ ...flow, attempts: flow.attempts + 1 }));
      });
      for (const flow of claimed) {
        try {
          await handOver(flow);
        } catch (error) {
          await failed(flow, error);
        }
      }
      return claimed.length;
    },

    /** Flows idle past the window end, and anything an ended flow still holds is erased (W4). */
    async sweep(): Promise<number> {
      const cutoff = new Date(clock.now().getTime() - IDLE_MS);
      return db.transaction(async (tx) => {
        const idle = await tx
          .select()
          .from(whatsappFlows)
          .where(and(eq(whatsappFlows.status, 'active'), lt(whatsappFlows.lastInputAt, cutoff)))
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        for (const row of idle) await move(tx, row, 'expired');
        await tx
          .update(whatsappFlows)
          .set({ answers: {}, secretsEnc: null })
          .where(and(inArray(whatsappFlows.status, ENDED), isNotNull(whatsappFlows.secretsEnc)));
        return idle.length;
      });
    },
  };

  async function conversationOf(id: string): Promise<Conversation> {
    const [row] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!row?.phoneEnc) throw new Error('the flow’s thread has no number');
    return row;
  }

  /** Saves the draft and its documents, gets a link and sends it; throws to be retried. */
  async function handOver(flow: FlowRow) {
    if (!deps.onboarding) throw new Error('core-api drafts are not configured');
    if (flow.kind === 'enquiry') throw new Error('an enquiry is not handed over');
    const conversation = await conversationOf(flow.conversationId);
    // The link can only go inside the window (M5): checked before anything reaches core-api.
    const windowOpen = () =>
      conversation.lastInboundAt !== null &&
      clock.now().getTime() - conversation.lastInboundAt.getTime() < IDLE_MS;
    if (!windowOpen()) throw new WindowClosed();
    const answers = flow.answers as Answers;
    const secrets = secretsOf(flow);
    const phone = sealer.open(conversation.phoneEnc!);
    const draft = await deps.onboarding.saveDraft({
      kind: PARTY_KIND[flow.kind],
      phone,
      conversationRef: conversation.id,
      flowRef: flow.id,
      displayName: answers.businessName ?? '',
      legalName: secrets.legalName ?? '',
      businessType: answers.businessType ?? 'individual',
      gstClassification: answers.gstClassification ?? 'unregistered',
      pan: secrets.pan ?? '',
      gstin: secrets.gstin ?? null,
      trades: answers.trades ?? [],
      servicePincodes: answers.servicePincodes ?? [],
      profession: answers.profession ?? null,
    });
    // Known at once, so a flow that ends from here on has its draft discarded.
    await db.update(whatsappFlows).set({ draftRef: draft.id }).where(eq(whatsappFlows.id, flow.id));
    let skipped = 0;
    for (const document of answers.documents ?? []) {
      let file: { bytes: Uint8Array; contentType: string };
      try {
        file = await provider.fetchMedia(document.ref);
      } catch {
        skipped += 1;
        continue;
      }
      const contentType = file.contentType;
      if (file.bytes.length > MAX_DOCUMENT_BYTES || !isDocumentType(contentType)) {
        skipped += 1;
        continue;
      }
      const outcome = await deps.onboarding.addDocument(draft.id, {
        sourceRef: document.ref,
        contentType,
        dataBase64: Buffer.from(file.bytes).toString('base64'),
      });
      if (outcome === 'refused') skipped += 1;
    }
    if (!windowOpen()) throw new WindowClosed();
    // Stopped meanwhile (§3.1): no link, and the draft is discarded.
    if (!(await stillHandingOver(flow.id))) return;
    const { token } = await deps.onboarding.handover(draft.id);
    const audience = flow.kind === 'trade' ? 'trade' : flow.kind;
    const link = appLink(deps.domains, { kind: 'whatsapp_application', token, audience });
    const missing =
      skipped > 0
        ? `\n\n${skipped} of your documents could not be saved; our team may ask you for them.`
        : '';
    const text = `Your application is ready to finish: ${link}\n\nSign in, check what we filled in, give your consent and submit it there. The link works once, for 7 days.${missing}`;
    await send(conversation, { text }, true, text.replace(token, '•••'));
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(whatsappFlows)
        .where(eq(whatsappFlows.id, flow.id))
        .for('update');
      if (row?.status !== 'handing_over') return;
      await move(tx, row, 'handed_over', {
        draftRef: draft.id,
        nextAttemptAt: null,
        lastError: null,
      });
    });
  }

  /**
   * Whether the flow still waits for its link; when it ended meanwhile (STOP), its draft is
   * marked for discarding.
   */
  async function stillHandingOver(id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(whatsappFlows)
        .where(eq(whatsappFlows.id, id))
        .for('update');
      if (row?.status === 'handing_over') return true;
      if (row?.draftRef) {
        await tx
          .update(whatsappFlows)
          .set({ nextAttemptAt: clock.now() })
          .where(eq(whatsappFlows.id, id));
      }
      return false;
    });
  }

  /** A failed attempt: tried again with backoff, or after the last one (or the window), ended. */
  async function failed(flow: FlowRow, error: unknown) {
    const final = flow.attempts >= MAX_ATTEMPTS || error instanceof WindowClosed;
    const reason = (error instanceof Error ? error.message : 'hand-over failed').slice(0, 200);
    if (deps.logger) {
      deps.logger.warn(
        { flowId: flow.id, attempts: flow.attempts, final, reason },
        'hand-over failed',
      );
    }
    const moved = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(whatsappFlows)
        .where(eq(whatsappFlows.id, flow.id))
        .for('update');
      if (row?.status !== 'handing_over') {
        // Ended meanwhile (STOP): its draft, if any, is discarded.
        if (row?.draftRef) {
          await tx
            .update(whatsappFlows)
            .set({ nextAttemptAt: clock.now() })
            .where(eq(whatsappFlows.id, flow.id));
        }
        return false;
      }
      if (final) {
        // A draft already at core-api is discarded by `discardDue`.
        await move(tx, row, 'failed', {
          nextAttemptAt: row.draftRef ? clock.now() : null,
          lastError: reason,
        });
        return true;
      }
      const delay = RETRY_BASE_MS * 2 ** (flow.attempts - 1);
      await tx
        .update(whatsappFlows)
        .set({
          nextAttemptAt: new Date(clock.now().getTime() + delay),
          lastError: reason,
          updatedAt: clock.now(),
        })
        .where(eq(whatsappFlows.id, flow.id));
      return false;
    });
    // Only the call that ended the flow apologises, once.
    if (moved && !(error instanceof WindowClosed)) {
      const conversation = await conversationOf(flow.conversationId).catch(() => undefined);
      if (conversation) {
        await send(conversation, {
          text: 'Sorry, we could not prepare your link. Please send MENU later to start again.',
        });
      }
    }
  }
}

export type WhatsappBot = ReturnType<typeof createWhatsappBot>;
