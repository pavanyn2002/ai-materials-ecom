// The payments aggregator's and the escrow bank's adapters (docs/design/adaptability.md §8,
// R3-33): today's implementations, wrapped. A `provider_instance` item of kind `payments` or
// `escrow_bank` names one with its non-secret settings and the Secrets Manager name of its
// credentials; PAYMENTS_PROVIDER and ESCROW_BANK_PROVIDER stay the default while no instance is in
// force. The names match the kernel's REMOTE_ADAPTERS.
import { AppError } from '@platform/kernel';
import { defineAdapter, ProviderTestError, type AnyAdapter } from '@platform/kernel/providers';
import { z } from 'zod';
import type { EscrowBankProvider } from './escrow-bank';
import { MockEscrowBank } from './escrow-bank-mock';
import { MockProvider } from './mock';
import { RazorpayProvider } from './razorpay';
import { ProviderUnavailableError, type PaymentProvider } from './types';

/** As config.ts asks of the webhook secrets. */
const MIN_WEBHOOK_SECRET = 16;
const RAZORPAY_KEY_ID = 'RAZORPAY_KEY_ID';
const RAZORPAY_KEY_SECRET = 'RAZORPAY_KEY_SECRET';

/**
 * Razorpay's own API hosts only, over HTTPS, as an origin: the instance's key goes there with
 * every call, its test included, so a draft naming any other host would hand the key to it before
 * a second admin has looked (R3-33 review).
 */
const RazorpayBaseUrl = z
  .url()
  .refine((value) => {
    // Zod runs every check, so this one may see a value the format check already refused.
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      (host === 'razorpay.com' || host.endsWith('.razorpay.com')) &&
      url.username === '' &&
      url.password === '' &&
      url.port === '' &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === ''
    );
  })
  .transform((value) => new URL(value).origin);

/** A webhook secret the adapter can sign and check with; else the test says it is missing. */
function webhookSecretOf(secret: string | null): string {
  if (!secret || secret.length < MIN_WEBHOOK_SECRET) throw new ProviderTestError('secret_missing');
  return secret;
}

/** The adapters, with the HTTP client Razorpay's are built and tested with (tests give a fake). */
export function paymentAdapters(options: { fetch?: typeof fetch | undefined } = {}) {
  const razorpay = (
    config: { baseUrl?: string | undefined },
    secrets: Readonly<Record<string, string>>,
    webhookSecret: string,
  ) =>
    new RazorpayProvider({
      // The instance's secrets, read by name when it was built; never logged.
      keyId: secrets[RAZORPAY_KEY_ID] ?? '',
      keySecret: secrets[RAZORPAY_KEY_SECRET] ?? '',
      webhookSecret,
      ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
      fetch: options.fetch,
    });
  return [
    defineAdapter({
      kind: 'payments',
      name: 'mock',
      label: 'Mock payment aggregator',
      configSchema: z.strictObject({}),
      secretNames: [],
      webhooks: true,
      production: false,
      capabilities: ['orders', 'virtual_accounts', 'payment_links', 'transfers', 'sub_merchants'],
      create: ({ webhookSecret }): PaymentProvider => new MockProvider(webhookSecret ?? ''),
      async test({ webhookSecret }) {
        webhookSecretOf(webhookSecret);
      },
    }),
    defineAdapter({
      kind: 'payments',
      name: 'razorpay',
      label: 'Razorpay (Route, Smart Collect)',
      configSchema: z.strictObject({ baseUrl: RazorpayBaseUrl.optional() }),
      secretNames: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET],
      webhooks: true,
      production: true,
      capabilities: ['orders', 'virtual_accounts', 'payment_links', 'transfers', 'sub_merchants'],
      create: ({ config, secrets, webhookSecret }): PaymentProvider =>
        razorpay(config, secrets, webhookSecret ?? ''),
      // The account's payment methods: a read that proves the key and changes nothing.
      async test({ config, secrets, webhookSecret }) {
        const provider = razorpay(config, secrets, webhookSecretOf(webhookSecret));
        try {
          await provider.checkoutOptions();
        } catch (error) {
          if (error instanceof ProviderUnavailableError) throw new ProviderTestError('unreachable');
          if (error instanceof AppError && error.code === 'PROVIDER_REJECTED') {
            const status = (error.details as { status?: number } | undefined)?.status;
            throw new ProviderTestError(
              status === 401 || status === 403 ? 'credentials_refused' : 'unexpected_answer',
            );
          }
          throw new ProviderTestError('unexpected_answer');
        }
      },
    }),
    // No escrow bank is contracted yet (D25): the mock alone, refused in production.
    defineAdapter({
      kind: 'escrow_bank',
      name: 'mock',
      label: 'Mock escrow bank',
      configSchema: z.strictObject({}),
      secretNames: [],
      webhooks: true,
      production: false,
      capabilities: ['deposits', 'statements'],
      create: ({ webhookSecret }): EscrowBankProvider => new MockEscrowBank(webhookSecret ?? ''),
      async test({ webhookSecret }) {
        webhookSecretOf(webhookSecret);
      },
    }),
  ] as readonly AnyAdapter[];
}

export const PAYMENT_ADAPTERS = paymentAdapters();
