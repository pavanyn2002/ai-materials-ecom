import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  type SQSClient,
} from '@aws-sdk/client-sqs';
import type { EventEnvelope, EventTransport } from './outbox';

/** In-memory transport for tests and local runs without a queue. */
export interface MemoryTransport extends EventTransport {
  readonly sent: EventEnvelope[];
}

export function memoryTransport(
  options: { failTimes?: number; delayMs?: number } = {},
): MemoryTransport {
  const sent: EventEnvelope[] = [];
  let failures = 0;
  return {
    sent,
    async send(envelope) {
      if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      if (failures < (options.failTimes ?? 0)) {
        failures += 1;
        throw new Error('transport down');
      }
      sent.push(envelope);
    },
  };
}

export interface SqsOptions {
  client: SQSClient;
  queueUrl: string;
}

/** Publishes envelopes to one SQS queue (EventBridge fan-out arrives with the infrastructure). */
export function sqsTransport({ client, queueUrl }: SqsOptions): EventTransport {
  return {
    async send(envelope) {
      await client.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify(envelope),
          MessageAttributes: { type: { DataType: 'String', StringValue: envelope.type } },
        }),
      );
    },
  };
}

export interface PollOptions extends SqsOptions {
  /** Called with the parsed message body. Throw to leave the message for redelivery. */
  handle: (body: unknown) => Promise<void>;
  waitTimeSeconds?: number;
  maxMessages?: number;
  onError?: (error: unknown, messageId: string | undefined) => void;
  /** Cancels an in-flight long poll, so shutdown does not wait for it. */
  signal?: AbortSignal;
}

export interface PollResult {
  received: number;
  handled: number;
  failed: number;
}

/**
 * Receives one batch. Handled messages are deleted; failed ones stay on the queue and come back
 * after the visibility timeout, until the queue's redrive policy moves them to its DLQ.
 */
export async function pollSqsOnce(options: PollOptions): Promise<PollResult> {
  const { client, queueUrl } = options;
  const { Messages = [] } = await client.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      MaxNumberOfMessages: options.maxMessages ?? 10,
      WaitTimeSeconds: options.waitTimeSeconds ?? 20,
    }),
    options.signal ? { abortSignal: options.signal } : {},
  );

  const result: PollResult = { received: Messages.length, handled: 0, failed: 0 };
  for (const message of Messages) {
    try {
      await options.handle(JSON.parse(message.Body ?? 'null'));
      await client.send(
        new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }),
      );
      result.handled += 1;
    } catch (error) {
      result.failed += 1;
      options.onError?.(error, message.MessageId);
    }
  }
  return result;
}
