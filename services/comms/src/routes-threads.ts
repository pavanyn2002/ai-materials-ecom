// Project threads for core-api (docs/design/project-home.md §4, H5). Core-api decides who may see
// a project and posts for that person; these routes trust it, so they are for services holding
// `comms:threads:write` only.
import { requirePrincipal } from '@platform/authz';
import type { ZodApp } from '@platform/http';
import { AppError, assertPartOn, DEFAULT_EDITION, type Edition } from '@platform/kernel';
import { z } from 'zod';
import type { ConversationMessage } from './inbox';
import type { Threads } from './threads';

const SERVICE = { auth: { permission: 'comms:threads:write', kinds: ['service'] } } as const;
const tags = ['threads'];
const When = z.iso.datetime();
const UserId = z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);
const OrgId = z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/);
const Params = z.object({ projectId: z.string().regex(/^prj_[0-9A-HJKMNP-TV-Z]{26}$/) });

const ThreadMessageDto = z.object({
  id: z.string(),
  authorKind: z.enum(['customer', 'vendor', 'staff']),
  authorRef: z.string(),
  body: z.string(),
  createdAt: When,
});
const messageOut = (m: ConversationMessage): z.infer<typeof ThreadMessageDto> => ({
  id: m.id,
  // A project thread has only participants' and staff's messages.
  authorKind: m.authorKind as 'customer' | 'vendor' | 'staff',
  authorRef: m.authorRef ?? '',
  body: m.body,
  createdAt: m.createdAt.toISOString(),
});

/** Project threads are the Projects product's (editions.md §4.3): without it each route answers FEATURE_OFF. */
export function registerThreadRoutes(
  app: ZodApp,
  threads: Threads,
  edition: Edition = DEFAULT_EDITION,
): void {
  const projectsOn = () => assertPartOn(edition, 'projects');
  app.get(
    '/internal/project-threads/:projectId/messages',
    {
      config: SERVICE,
      schema: {
        operationId: 'projectThreadMessages',
        tags,
        params: Params,
        // The last message the reader has; without it, the latest messages.
        querystring: z.object({
          after: z
            .string()
            .regex(/^cmg_[0-9A-HJKMNP-TV-Z]{26}$/)
            .optional(),
        }),
        response: {
          200: z.object({
            conversationId: z.string().nullable(),
            messages: z.array(ThreadMessageDto),
          }),
        },
      },
    },
    async (request) => {
      projectsOn();
      const { after } = request.query;
      const { conversation, messages } = await threads.messages(request.params.projectId, after);
      return { conversationId: conversation?.id ?? null, messages: messages.map(messageOut) };
    },
  );

  app.post(
    '/internal/project-threads/:projectId/messages',
    {
      config: SERVICE,
      schema: {
        operationId: 'postProjectThreadMessage',
        tags,
        params: Params,
        body: z.object({
          participants: z.object({ customerId: UserId, vendorOrgId: OrgId.nullable() }),
          author: z.object({ kind: z.enum(['customer', 'vendor']), ref: UserId }),
          body: z.string().trim().min(1).max(4000),
          clientId: z.uuid(),
        }),
        response: {
          200: ThreadMessageDto.extend({ conversationId: z.string() }),
          201: ThreadMessageDto.extend({ conversationId: z.string() }),
        },
      },
    },
    async (request, reply) => {
      projectsOn();
      const { participants, author, body, clientId } = request.body;
      const posted = await threads.post(
        request.params.projectId,
        participants,
        author,
        body,
        clientId,
      );
      return reply
        .code(posted.replayed ? 200 : 201)
        .send({ ...messageOut(posted.message), conversationId: posted.conversation.id });
    },
  );

  // A message withheld under a takedown order (intermediary-takedowns.md §5, FG-02).
  app.post(
    '/internal/project-threads/messages/:messageId/withhold',
    {
      config: SERVICE,
      schema: {
        operationId: 'withholdProjectThreadMessage',
        tags,
        params: z.object({ messageId: z.string().regex(/^cmg_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: {
          200: z.object({
            /** False when it was withheld already: nothing changed. */
            withheld: z.boolean(),
            /** The original, returned once for core-api to preserve as evidence. */
            original: z
              .object({
                conversationId: z.string(),
                authorKind: z.string(),
                authorRef: z.string().nullable(),
                body: z.string(),
                createdAt: When,
              })
              .nullable(),
          }),
        },
      },
    },
    async (request) => {
      projectsOn();
      const principal = requirePrincipal(request);
      const by = principal.kind === 'service' ? principal.clientId : 'unknown';
      const done = await threads.withhold(request.params.messageId, by);
      if (!done) throw new AppError('NOT_FOUND', 404, 'No such project-thread message.');
      return done;
    },
  );
}
