import { CreateQueueCommand, SQSClient } from '@aws-sdk/client-sqs';
import { UserCreatedV1 } from '@platform/contracts';
import { newId } from '@platform/kernel';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pollSqsOnce, sqsTransport, startQueueConsumer } from '../src/index';

let container: StartedTestContainer;
let client: SQSClient;

const envelope = () =>
  UserCreatedV1.schema.parse({
    id: newId('evt'),
    type: 'identity.user.created.v1',
    occurredAt: '2026-10-13T06:00:00.000Z',
    producer: 'identity',
    data: { userId: newId('usr'), signupMethod: 'phone_otp' },
  });

const createQueue = async (name: string) =>
  (
    await client.send(
      new CreateQueueCommand({ QueueName: name, Attributes: { VisibilityTimeout: '1' } }),
    )
  ).QueueUrl as string;

beforeAll(async () => {
  container = await new GenericContainer('softwaremill/elasticmq-native:1.6.11')
    .withExposedPorts(9324)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  client = new SQSClient({
    region: 'ap-south-1',
    endpoint: `http://${container.getHost()}:${container.getMappedPort(9324)}`,
    credentials: { accessKeyId: 'x', secretAccessKey: 'x' },
  });
}, 120_000);

// Stopping the container can outlast the default hook timeout on a loaded machine.
afterAll(async () => {
  client?.destroy();
  await container?.stop();
}, 60_000);

describe('SQS transport and consumer', () => {
  it('delivers an envelope and deletes it after a successful handle', async () => {
    const queueUrl = await createQueue('ok-queue');
    const sent = envelope();
    await sqsTransport({ client, queueUrl }).send(sent);

    const received: unknown[] = [];
    const first = await pollSqsOnce({
      client,
      queueUrl,
      waitTimeSeconds: 1,
      handle: async (body) => {
        received.push(body);
      },
    });
    expect(first).toEqual({ received: 1, handled: 1, failed: 0 });
    expect(received).toEqual([sent]);

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(
      await pollSqsOnce({ client, queueUrl, waitTimeSeconds: 1, handle: async () => {} }),
    ).toEqual({
      received: 0,
      handled: 0,
      failed: 0,
    });
  });

  it('leaves a message on the queue when the handler fails, so it is redelivered', async () => {
    const queueUrl = await createQueue('retry-queue');
    await sqsTransport({ client, queueUrl }).send(envelope());

    const failed = await pollSqsOnce({
      client,
      queueUrl,
      waitTimeSeconds: 1,
      handle: async () => {
        throw new Error('handler failed');
      },
    });
    expect(failed).toEqual({ received: 1, handled: 0, failed: 1 });

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const retried = await pollSqsOnce({
      client,
      queueUrl,
      waitTimeSeconds: 2,
      handle: async () => {},
    });
    expect(retried).toEqual({ received: 1, handled: 1, failed: 0 });
  });
});

describe('startQueueConsumer', () => {
  it('handles queued messages in the background until stopped', async () => {
    const queueUrl = await createQueue('consumer-queue');
    const sent = envelope();
    await sqsTransport({ client, queueUrl }).send(sent);
    const received: unknown[] = [];
    const consumer = startQueueConsumer({
      client,
      queueUrl,
      onError: () => {},
      handle: async (body) => {
        received.push(body);
      },
    });
    for (let i = 0; i < 100 && received.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await consumer.stop();
    expect(received).toEqual([sent]);
  });
});
