// The stand-in: an adapter that sends nothing and keeps each message in memory, for local work and
// tests. `production: false`, so the console refuses an instance of it in production; it needs no
// secret and no setting.
import { defineAdapter } from '@platform/kernel/providers';
import { z } from 'zod';
import { checkedMessage, type SentMessage, type SmsGateway, type TextMessage } from './gateway';

/** A message the stand-in took, with the reference it answered and when. */
export interface RecordedMessage extends TextMessage {
  providerRef: string;
  at: Date;
}

/** The stand-in's gateway, which also shows what it was sent. */
export interface StandInGateway extends SmsGateway {
  sent(): readonly RecordedMessage[];
}

export const standInAdapter = defineAdapter({
  kind: 'sms',
  name: 'example-mock',
  label: 'Example SMS stand-in (records messages)',
  configSchema: z.strictObject({}),
  secretNames: [],
  webhooks: false,
  production: false,
  capabilities: [],
  create: ({ clock }): StandInGateway => {
    let messages: readonly RecordedMessage[] = [];
    return {
      async send(message): Promise<SentMessage> {
        const checked = checkedMessage(message);
        const providerRef = `example-mock-${messages.length + 1}`;
        messages = [...messages, { ...checked, providerRef, at: clock.now() }];
        return { providerRef };
      },
      sent: () => messages,
    };
  },
  // Nothing to reach: its settings are checked by the schema, and it has no credentials.
  async test() {},
});
