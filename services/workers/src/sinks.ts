// Where analytics events land (plan R0-10). Locally: JSONL files partitioned by day. In AWS:
// Kinesis Data Firehose, which writes the same lines to s3://<lake>/events/dt=<day>/ for Athena.
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PutRecordBatchCommand, type FirehoseClient } from '@aws-sdk/client-firehose';
import type { AnalyticsEvent } from '@platform/analytics';

export interface Sink {
  write(events: readonly AnalyticsEvent[]): Promise<void>;
}

/** The partition key Athena projects over (`dt=YYYY-MM-DD`, UTC). */
export const dayOf = (event: AnalyticsEvent) => event.at.slice(0, 10);
const line = (event: AnalyticsEvent) => `${JSON.stringify(event)}\n`;

export function jsonlSink(dir: string): Sink {
  return {
    async write(events) {
      const byDay = new Map<string, string>();
      for (const event of events) {
        byDay.set(dayOf(event), (byDay.get(dayOf(event)) ?? '') + line(event));
      }
      for (const [day, lines] of byDay) {
        const folder = join(dir, 'events', `dt=${day}`);
        await mkdir(folder, { recursive: true });
        await appendFile(join(folder, 'events.jsonl'), lines, 'utf8');
      }
    },
  };
}

/** Firehose takes at most 500 records per call; failed records are retried once, then thrown. */
const BATCH = 500;

export function firehoseSink(options: { client: FirehoseClient; streamName: string }): Sink {
  const put = async (records: { Data: Uint8Array }[]) =>
    options.client.send(
      new PutRecordBatchCommand({ DeliveryStreamName: options.streamName, Records: records }),
    );
  return {
    async write(events) {
      for (let i = 0; i < events.length; i += BATCH) {
        let records = events
          .slice(i, i + BATCH)
          .map((event) => ({ Data: new TextEncoder().encode(line(event)) }));
        for (let attempt = 0; attempt < 2 && records.length > 0; attempt += 1) {
          const result = await put(records);
          records = result.FailedPutCount
            ? records.filter((_, index) => result.RequestResponses?.[index]?.ErrorCode)
            : [];
        }
        if (records.length > 0) {
          throw new Error(`Firehose refused ${records.length} analytics record(s)`);
        }
      }
    },
  };
}
