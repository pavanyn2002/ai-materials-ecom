// Project threads (docs/design/project-home.md §4, H5): one in-app conversation per project, with
// its customer, its contracted vendor and staff. Core-api checks who may see the project and
// posts for them; staff write from the inbox. Each message tells the participants who did not
// write it, through Comms' own event and notifier. Message text is kept, never logged.
import { ThreadMessagePostedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { conversationMessages, conversations, type ThreadParticipants } from './db/schema';
import type { Conversation, ConversationMessage } from './inbox';

export type ThreadAuthor = { kind: 'customer' | 'vendor' | 'staff'; ref: string };

const PAGE = 100;
const isUnique = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const contextOf = (projectId: string) => `project:${projectId}`;
/**
 * What a project-thread message withheld under a takedown order reads for everyone
 * (intermediary-takedowns.md §5, FG-02); its original goes back to core-api once, as evidence.
 */
export const WITHHELD_TEXT = 'This message was removed under a legal order or complaint.';
const projectOf = (conversation: Conversation) => conversation.contextRef!.replace(/^project:/, '');

export function createThreads(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  const find = async (exec: Db | Tx, projectId: string) => {
    const [row] = await exec
      .select()
      .from(conversations)
      .where(eq(conversations.contextRef, contextOf(projectId)));
    return row;
  };

  /** The project's thread, opened on first use; its participants follow the project's. */
  async function ensure(tx: Tx, projectId: string, participants: ThreadParticipants) {
    const now = clock.now();
    await tx
      .insert(conversations)
      .values({
        id: newId('cnv'),
        channel: 'in_app',
        contextRef: contextOf(projectId),
        participants,
        status: 'open',
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .update(conversations)
      .set({ participants, updatedAt: now })
      .where(eq(conversations.contextRef, contextOf(projectId)))
      .returning();
    return row!;
  }

  /** One message, once per client id; tells the other participants. */
  async function write(
    tx: Tx,
    conversation: Conversation,
    author: ThreadAuthor,
    body: string,
    clientId: string | null,
  ): Promise<{ message: ConversationMessage; replayed: boolean }> {
    if (clientId) {
      const [earlier] = await tx
        .select()
        .from(conversationMessages)
        .where(
          and(
            eq(conversationMessages.conversationId, conversation.id),
            eq(conversationMessages.clientId, clientId),
          ),
        );
      if (earlier) {
        if (earlier.authorRef !== author.ref || earlier.body !== body) {
          throw new AppError(
            'IDEMPOTENCY_KEY_REUSED',
            422,
            'This message id was used for a different message.',
          );
        }
        return { message: earlier, replayed: true };
      }
    }
    const now = clock.now();
    const [message] = await tx
      .insert(conversationMessages)
      .values({
        id: newId('cmg'),
        conversationId: conversation.id,
        direction: author.kind === 'staff' ? 'out' : 'in',
        body,
        provider: 'in_app',
        status: 'sent',
        sentBy: author.kind === 'staff' ? author.ref : null,
        authorKind: author.kind,
        authorRef: author.ref,
        clientId,
        createdAt: now,
      })
      .returning();
    await tx
      .update(conversations)
      .set({ status: 'open', lastMessageAt: now, updatedAt: now })
      .where(eq(conversations.id, conversation.id));
    const people = conversation.participants!;
    await enqueueEvent(
      tx,
      ThreadMessagePostedV1,
      {
        data: {
          conversationId: conversation.id,
          messageId: message!.id,
          projectId: projectOf(conversation),
          authorKind: author.kind,
          notifyCustomerId: author.kind === 'customer' ? null : people.customerId,
          notifyVendorOrgId: author.kind === 'vendor' ? null : people.vendorOrgId,
        },
        producer: 'comms',
      },
      clock,
    );
    return { message: message!, replayed: false };
  }

  return {
    /** Messages oldest first, after a message time when paging forward; none before the first. */
    /**
     * The latest `PAGE` messages, oldest first; or, after a message the reader already has, the
     * next ones in order (time, then id, so messages of the same instant are never skipped).
     */
    async messages(projectId: string, afterId?: string) {
      const conversation = await find(db, projectId);
      if (!conversation) return { conversation: null, messages: [] };
      const inThread = eq(conversationMessages.conversationId, conversation.id);
      if (!afterId) {
        const latest = await db
          .select()
          .from(conversationMessages)
          .where(inThread)
          .orderBy(desc(conversationMessages.createdAt), desc(conversationMessages.id))
          .limit(PAGE);
        return { conversation, messages: latest.reverse() };
      }
      const [cursor] = await db
        .select({ createdAt: conversationMessages.createdAt, id: conversationMessages.id })
        .from(conversationMessages)
        .where(and(inThread, eq(conversationMessages.id, afterId)));
      if (!cursor) return { conversation, messages: [] };
      const messages = await db
        .select()
        .from(conversationMessages)
        .where(
          and(
            inThread,
            sql`(${conversationMessages.createdAt}, ${conversationMessages.id}) > (${cursor.createdAt}, ${cursor.id})`,
          ),
        )
        .orderBy(asc(conversationMessages.createdAt), asc(conversationMessages.id))
        .limit(PAGE);
      return { conversation, messages };
    },

    /** A participant's message, as core-api posts it after its own access check. */
    post(
      projectId: string,
      participants: ThreadParticipants,
      author: ThreadAuthor,
      body: string,
      clientId: string,
    ) {
      if (author.kind === 'vendor' && !participants.vendorOrgId) {
        throw new AppError('NOT_A_PARTICIPANT', 403, 'The project has no contracted vendor.');
      }
      const attempt = () =>
        db.transaction(async (tx) => {
          const conversation = await ensure(tx, projectId, participants);
          return { conversation, ...(await write(tx, conversation, author, body, clientId)) };
        });
      // The same message sent twice at once: the loser finds the winner's and replays it.
      return attempt().catch((error: unknown) => {
        if (isUnique(error)) return attempt();
        throw error;
      });
    },

    /**
     * A project-thread message's text withheld under a takedown order (FG-02): replaced for every
     * reader, the original returned once; a second call withholds nothing. Undefined for a message
     * that is not in a project thread.
     */
    async withhold(messageId: string, requestedBy: string) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select({ message: conversationMessages, contextRef: conversations.contextRef })
          .from(conversationMessages)
          .innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId))
          .where(eq(conversationMessages.id, messageId))
          .for('update', { of: conversationMessages });
        if (!row || !row.contextRef?.startsWith('project:')) return undefined;
        const { message } = row;
        if (message.body === WITHHELD_TEXT) return { withheld: false as const, original: null };
        await tx
          .update(conversationMessages)
          .set({ body: WITHHELD_TEXT })
          .where(eq(conversationMessages.id, messageId));
        await writeAudit(
          tx,
          {
            actor: { type: 'service', id: requestedBy },
            action: 'comms.thread.message_withheld',
            aggregate: { type: 'conversation', id: message.conversationId },
            after: { messageId },
          },
          clock,
        );
        return {
          withheld: true as const,
          original: {
            conversationId: message.conversationId,
            authorKind: message.authorKind,
            authorRef: message.authorRef,
            body: message.body,
            createdAt: message.createdAt.toISOString(),
          },
        };
      });
    },

    /** A staff message from the inbox (no reply window: that is a WhatsApp rule). */
    reply: (conversation: Conversation, staffId: string, text: string) =>
      db.transaction(
        async (tx) =>
          (await write(tx, conversation, { kind: 'staff', ref: staffId }, text, null)).message,
      ),
  };
}

export type Threads = ReturnType<typeof createThreads>;
