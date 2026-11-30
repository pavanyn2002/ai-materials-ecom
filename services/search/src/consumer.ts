// The indexer's queue loop (docs/design/search.md §5, §7). It receives nothing while OpenSearch
// is unreachable, so messages wait on the queue instead of using up their attempts and landing
// in the dead-letter queue; it starts again once OpenSearch answers and the index exists.
import type { SQSClient } from '@aws-sdk/client-sqs';
import type { Logger } from '@platform/kernel/logger';
import { pollSqsOnce, runUntilAborted, type Stoppable } from '@platform/outbox';
import type { ProductIndex } from './product-index';

/** How long to wait before asking OpenSearch again. */
export const RETRY_MS = 5_000;

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/**
 * True once OpenSearch answers and the index exists (it is created on first contact); logs each
 * change between reachable and not, rather than every attempt.
 */
export function openSearchReady(
  index: Pick<ProductIndex, 'ensure'>,
  logger: Pick<Logger, 'info' | 'warn'>,
): () => Promise<boolean> {
  let up: boolean | undefined;
  return async () => {
    try {
      await index.ensure();
      if (up !== true) logger.info('OpenSearch reachable; the index is ready');
      up = true;
    } catch (error) {
      if (up !== false) logger.warn({ err: error }, 'OpenSearch unreachable; indexing waits');
      up = false;
    }
    return up;
  };
}

/**
 * Polls the queue while `ready` holds. Without a queue it still waits for OpenSearch once, so the
 * index is created and queries stop answering 503.
 */
export function startIndexing(options: {
  client: SQSClient;
  queueUrl: string | undefined;
  ready: () => Promise<boolean>;
  handle: (body: unknown) => Promise<unknown>;
  onError: (error: unknown) => void;
  retryMs?: number;
}): Stoppable {
  const controller = new AbortController();
  const { signal } = controller;
  const retryMs = options.retryMs ?? RETRY_MS;
  const done = runUntilAborted({
    signal,
    onError: options.onError,
    idleMs: 0,
    errorBackoffMs: retryMs,
    work: async () => {
      if (!(await options.ready())) {
        await pause(retryMs, signal);
        return 0;
      }
      if (!options.queueUrl) {
        controller.abort();
        return 0;
      }
      const result = await pollSqsOnce({
        client: options.client,
        queueUrl: options.queueUrl,
        waitTimeSeconds: 10,
        signal,
        handle: async (body) => {
          await options.handle(body);
        },
        onError: (error) => options.onError(error),
      });
      return result.received;
    },
  });
  return {
    stop: async () => {
      controller.abort();
      await done;
    },
  };
}
