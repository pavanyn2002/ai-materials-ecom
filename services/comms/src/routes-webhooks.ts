// POST /v1/webhooks/ses: SES delivery events via SNS (design §5, §7). Public, but nothing is
// acted on until the SNS signature checks out. SNS posts JSON as text/plain, so this route lives
// in its own scope with a string body parser. An SES provider instance publishing to a topic of
// its own (adaptability.md §8, R3-33) posts to `/v1/webhooks/ses/<name>`, pinned to that topic,
// and its events touch only the emails it sent.
import type { ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { SenderSource } from './senders';
import { isSubscribeUrlFor, sesStatuses, verifySns, type SnsMessage } from './sns';
import { recordProviderStatus } from './status';

const MAX_BYTES = 256 * 1024;

export interface SnsOptions {
  /** Fetches the PEM certificate at an SNS URL (cached by the caller). */
  fetchCert(url: string): Promise<string>;
  /** Confirms a subscription by visiting its SubscribeURL. */
  confirm(url: string): Promise<void>;
  /** The one topic accepted (SES_EVENTS_TOPIC_ARN); unset, every message is refused. */
  topicArn?: string | undefined;
}

export async function registerWebhookRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    clock: Clock;
    hmacKey: string;
    sns: SnsOptions;
    /** The senders in force (§8); unset: the environment's alone, every delivery its own. */
    senders?: SenderSource | undefined;
    logger?: Logger | false;
  },
): Promise<void> {
  /** One SNS post on a topic, applied to the deliveries of the instances whose events come so. */
  async function receive(
    body: unknown,
    topicArn: string | undefined,
    providerInstances: readonly (string | null)[] | undefined,
  ) {
    let message: SnsMessage;
    try {
      message = JSON.parse(String(body)) as SnsMessage;
    } catch {
      throw new AppError('WEBHOOK_INVALID', 400, 'Not an SNS message.');
    }
    const check = await verifySns(message, {
      fetchCert: deps.sns.fetchCert,
      now: deps.clock.now(),
      topicArn,
    });
    if (!check.ok) {
      throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'SNS signature check failed.', {
        reason: check.reason,
      });
    }
    if (message.Type === 'SubscriptionConfirmation') {
      // verifySns has pinned the topic; the link must confirm that same topic, at SNS.
      if (!isSubscribeUrlFor(message.SubscribeURL, message.TopicArn)) {
        throw new AppError(
          'WEBHOOK_INVALID',
          400,
          'Subscription URL is not an SNS confirmation for this topic.',
        );
      }
      await deps.sns.confirm(message.SubscribeURL as string);
      return { received: true as const, applied: 0 };
    }
    if (message.Type !== 'Notification') return { received: true as const, applied: 0 };
    const statuses = sesStatuses(message.Message);
    for (const status of statuses) {
      await recordProviderStatus(deps.db, { hmacKey: deps.hmacKey }, deps.clock, {
        ...status,
        ...(providerInstances ? { providerInstances } : {}),
      });
    }
    return { received: true as const, applied: statuses.length };
  }

  await app.register(async (scope) => {
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(
      ['application/json', 'text/plain'],
      { parseAs: 'string', bodyLimit: MAX_BYTES },
      (_request, body, done) => done(null, body),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/ses',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveSesEvents',
          tags: ['webhooks'],
          response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
        },
      },
      // The environment's topic: the default's emails and those of SES instances without a topic.
      async (request) =>
        receive(request.body, deps.sns.topicArn, deps.senders?.sesOnDefaultTopic()),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/ses/:name',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveSesInstanceEvents',
          tags: ['webhooks'],
          params: z.object({ name: z.string().regex(/^[a-z][a-z0-9-]{1,29}$/) }),
          response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
        },
      },
      async (request) => {
        const instance = deps.senders?.sesInstance(request.params.name);
        if (!instance) throw new AppError('NOT_FOUND', 404, 'No such email provider.');
        return receive(request.body, instance.topicArn, [instance.instance]);
      },
    );
  });
}
