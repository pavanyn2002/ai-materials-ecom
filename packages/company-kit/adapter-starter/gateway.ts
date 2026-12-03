// The interface the module calls, for the starter's worked example (kind `sms`): send one text
// message to an Indian mobile number and get the provider's reference back. It is kept minimal on
// purpose. A real kind's interface lives in the service that owns the kind and is what a real
// adapter's `create` returns: for SMS that is Comms' `Sender` (services/comms/src/senders.ts).
import { normaliseContact } from '@platform/kernel';

/** One text message: `to` is an Indian mobile number, in any form a person would type it. */
export interface TextMessage {
  to: string;
  text: string;
}

/** What the provider answered: its own reference for the message (for delivery reports). */
export interface SentMessage {
  providerRef: string;
}

/** The provider the module calls; each adapter's `create` builds one. */
export interface SmsGateway {
  send(message: TextMessage): Promise<SentMessage>;
}

/** The longest text the example sends: a few SMS parts, never a document. */
export const MAX_TEXT_LENGTH = 1000;

/** The message with its number in E.164 (`+91…`); throws before any provider is called. */
export function checkedMessage(message: TextMessage): TextMessage {
  const to = normaliseContact('phone', message.to);
  if (!to?.startsWith('+91')) throw new Error('The number is not an Indian mobile number.');
  const text = message.text.trim();
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) {
    throw new Error(`The text must be 1 to ${MAX_TEXT_LENGTH} characters.`);
  }
  return { to, text };
}
