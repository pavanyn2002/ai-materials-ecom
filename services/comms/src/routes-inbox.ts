// The conversation inbox for staff (docs/design/messaging.md §4): threads, their messages with the
// number masked, WhatsApp replies inside the window, closing and assigning.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { Conversation, ConversationMessage, Inbox } from './inbox';

const READ = { auth: { permission: 'comms:inbox:read', kinds: ['staff'] } } as const;
const REPLY = { auth: { permission: 'comms:inbox:reply', kinds: ['staff'] } } as const;
const tags = ['inbox'];
const When = z.iso.datetime();
const Params = z.object({ id: z.string().regex(/^cnv_[0-9A-HJKMNP-TV-Z]{26}$/) });

const ConversationDto = z.object({
  id: z.string(),
  channel: z.enum(['sms', 'whatsapp', 'in_app']),
  /** In-app threads: what the thread is about, e.g. `project:prj_…`. */
  contextRef: z.string().nullable(),
  status: z.enum(['open', 'closed']),
  assignedTo: z.string().nullable(),
  lastInboundAt: When.nullable(),
  lastMessageAt: When,
});
const MessageDto = z.object({
  id: z.string(),
  direction: z.enum(['in', 'out']),
  /** `bot`: the WhatsApp flows' own messages (whatsapp-onboarding.md §2.1). */
  authorKind: z.enum(['contact', 'customer', 'vendor', 'staff', 'bot']),
  body: z.string(),
  status: z.enum(['received', 'sent', 'delivered', 'read', 'failed']),
  sentBy: z.string().nullable(),
  createdAt: When,
});
const DetailDto = z.object({
  conversation: ConversationDto,
  /** Masked: staff recognise the number but never see it whole (M4). None for in-app threads. */
  phone: z.string().nullable(),
  /** Whether a free-form WhatsApp reply is allowed now (M5). */
  replyOpen: z.boolean(),
  messages: z.array(MessageDto),
});

const conversationOut = (c: Conversation): z.infer<typeof ConversationDto> => ({
  id: c.id,
  channel: c.channel,
  contextRef: c.contextRef,
  status: c.status,
  assignedTo: c.assignedTo,
  lastInboundAt: c.lastInboundAt?.toISOString() ?? null,
  lastMessageAt: c.lastMessageAt.toISOString(),
});
const messageOut = (m: ConversationMessage): z.infer<typeof MessageDto> => ({
  id: m.id,
  direction: m.direction,
  authorKind: m.authorKind,
  body: m.body,
  status: m.status,
  sentBy: m.sentBy,
  createdAt: m.createdAt.toISOString(),
});

const staffOf = (request: FastifyRequest) =>
  (requirePrincipal(request) as { userId: string }).userId;

export function registerInboxRoutes(app: ZodApp, inbox: Inbox): void {
  // Services only (the CRM): the number in full, which staff never see whole (M4).
  app.get(
    '/internal/conversations/:id',
    {
      config: { auth: { permission: 'comms:conversations:read', kinds: ['service'] } },
      schema: {
        operationId: 'getConversationForService',
        tags,
        params: Params,
        response: {
          200: z.object({
            id: z.string(),
            channel: z.enum(['sms', 'whatsapp']),
            phone: z.string(),
            latestInbound: z.object({ id: z.string(), body: z.string(), at: When }).nullable(),
          }),
        },
      },
    },
    async (request) => {
      const { conversation, phone, latestInbound } = await inbox.forService(request.params.id);
      return {
        id: conversation.id,
        // forService refuses in-app threads: they have no number.
        channel: conversation.channel as 'sms' | 'whatsapp',
        phone,
        latestInbound: latestInbound
          ? {
              id: latestInbound.id,
              body: latestInbound.body,
              at: latestInbound.createdAt.toISOString(),
            }
          : null,
      };
    },
  );

  const detail = async (id: string) => {
    const { conversation, messages, maskedPhone, replyOpen } = await inbox.detail(id);
    return {
      conversation: conversationOut(conversation),
      phone: maskedPhone,
      replyOpen,
      messages: messages.map(messageOut),
    };
  };

  app.get(
    '/admin/conversations',
    {
      config: READ,
      schema: {
        operationId: 'listConversations',
        tags,
        querystring: z.object({
          status: z.enum(['open', 'closed']).optional(),
          before: When.optional(),
        }),
        response: { 200: z.object({ conversations: z.array(ConversationDto) }) },
      },
    },
    async (request) => {
      const { status, before } = request.query;
      const rows = await inbox.list({ status, before: before ? new Date(before) : undefined });
      return { conversations: rows.map(conversationOut) };
    },
  );

  app.get(
    '/admin/conversations/:id',
    {
      config: READ,
      schema: {
        operationId: 'getConversation',
        tags,
        params: Params,
        response: { 200: DetailDto },
      },
    },
    async (request) => detail(request.params.id),
  );

  app.post(
    '/admin/conversations/:id/replies',
    {
      config: REPLY,
      schema: {
        operationId: 'replyToConversation',
        tags,
        params: Params,
        body: z.object({ text: z.string().trim().min(1).max(4096) }),
        response: { 201: MessageDto },
      },
    },
    async (request, reply) => {
      const message = await inbox.reply(request.params.id, request.body.text, staffOf(request));
      return reply.code(201).send(messageOut(message));
    },
  );

  app.post(
    '/admin/conversations/:id/status',
    {
      config: REPLY,
      schema: {
        operationId: 'setConversationStatus',
        tags,
        params: Params,
        body: z.object({ status: z.enum(['open', 'closed']) }),
        response: { 200: ConversationDto },
      },
    },
    async (request) =>
      conversationOut(
        await inbox.setStatus(request.params.id, request.body.status, staffOf(request)),
      ),
  );

  app.post(
    '/admin/conversations/:id/assign',
    {
      config: REPLY,
      schema: {
        operationId: 'assignConversation',
        tags,
        params: Params,
        body: z.object({
          assignee: z
            .string()
            .regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/)
            .nullable(),
        }),
        response: { 200: ConversationDto },
      },
    },
    async (request) =>
      conversationOut(
        await inbox.assign(request.params.id, request.body.assignee, staffOf(request)),
      ),
  );
}
