// A real adapter's skeleton: a provider reached over HTTPS with an API key. Replace the paths, the
// request and the answers with the provider's own API; keep the shape. Its settings are not
// secret (the endpoint, the sender id); the key is read from the instance's secret as `API_KEY`
// and is never logged, returned or put in an error.
import {
  defineAdapter,
  ProviderTestError,
  providerUrl,
  type TestFailure,
} from '@platform/kernel/providers';
import { z } from 'zod';
import { checkedMessage, type SentMessage, type SmsGateway } from './gateway';

/** The secret's key this adapter reads. */
export const API_KEY = 'API_KEY';
/** How long a send may take before it is given up (the test has the console's own limit). */
export const SEND_TIMEOUT_MS = 10_000;

export const HttpGatewayConfig = z.strictObject({
  /** The provider's API base: https to a public host, as every provider endpoint must be. */
  baseUrl: providerUrl(),
  /** The registered sender header (six letters for SMS in India). */
  senderId: z.string().regex(/^[A-Z]{6}$/, 'six capital letters'),
});
export type HttpGatewayConfig = z.output<typeof HttpGatewayConfig>;

/** What the provider answers for a message it took, and for the account (the test's call). */
const MessageAnswer = z.object({ id: z.string().min(1).max(200) });
const AccountAnswer = z.object({ id: z.string().min(1).max(200) });

const endpoint = (config: HttpGatewayConfig, path: string): string =>
  `${config.baseUrl.replace(/\/+$/, '')}${path}`;

function headersFor(secrets: Readonly<Record<string, string>>): Record<string, string> {
  const key = secrets[API_KEY];
  if (!key) throw new ProviderTestError('secret_missing');
  return { authorization: `Bearer ${key}`, accept: 'application/json' };
}

/** The reason a call failed, from its HTTP status. */
const failureOf = (status: number): TestFailure =>
  status === 401 || status === 403 ? 'credentials_refused' : 'unexpected_answer';

/**
 * One call to the provider. Redirects are refused, so the key is never sent to another host; a
 * network failure is `unreachable` (or `timeout` once the signal fired), a refused key is
 * `credentials_refused`, and anything not the expected JSON is `unexpected_answer`.
 */
async function call<T>(
  url: string,
  init: RequestInit & { signal: AbortSignal },
  answer: z.ZodType<T>,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: 'error' });
  } catch {
    throw new ProviderTestError(init.signal.aborted ? 'timeout' : 'unreachable');
  }
  if (!response.ok) throw new ProviderTestError(failureOf(response.status));
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ProviderTestError('unexpected_answer');
  }
  const parsed = answer.safeParse(body);
  if (!parsed.success) throw new ProviderTestError('unexpected_answer');
  return parsed.data;
}

export const httpAdapter = defineAdapter({
  kind: 'sms',
  name: 'example-http',
  label: 'Example SMS provider (HTTPS API)',
  configSchema: HttpGatewayConfig,
  secretNames: [API_KEY],
  webhooks: false,
  production: true,
  capabilities: [],
  create: ({ config, secrets }): SmsGateway => ({
    async send(message): Promise<SentMessage> {
      const checked = checkedMessage(message);
      const sent = await call(
        endpoint(config, '/v1/messages'),
        {
          method: 'POST',
          headers: { ...headersFor(secrets), 'content-type': 'application/json' },
          body: JSON.stringify({ to: checked.to, text: checked.text, sender: config.senderId }),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        },
        MessageAnswer,
      );
      return { providerRef: sent.id };
    },
  }),
  // The cheapest call with no side effect: reading the account proves the endpoint and the key.
  async test({ config, secrets, signal }) {
    await call(
      endpoint(config, '/v1/account'),
      { method: 'GET', headers: headersFor(secrets), signal },
      AccountAnswer,
    );
  },
});
