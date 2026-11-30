// E-invoicing's adapters (docs/design/adaptability.md §4.4, §8; D-ADAPT-6): the mock IRP (refused
// in production) and the NIC-shaped GSP. A `provider_instance` item of kind `einvoice` names one
// with its non-secret settings and the Secrets Manager name of its credentials; EINVOICE_PROVIDER
// stays the default while no instance is in force. The names match the kernel's REMOTE_ADAPTERS.
import {
  defineAdapter,
  ProviderTestError,
  providerUrl,
  type AnyAdapter,
} from '@platform/kernel/providers';
import { z } from 'zod';
import { GSP_SECRET_NAMES, GspEInvoiceProvider } from './gsp';
import { MockEInvoiceProvider } from './mock';
import { EInvoiceUnavailable, type EInvoiceProvider } from './types';

/** As config.ts asks of EINVOICE_MOCK_SIGNING_KEY. */
const MIN_SIGNING_KEY = 16;
const MOCK_KEY = 'EINVOICE_MOCK_SIGNING_KEY';
/**
 * The GSP host (`host[:port]`) the credentials were issued for, put in the secret by its owner:
 * a draft pointing `baseUrl` elsewhere never sends them there, not even in a test (§8).
 */
export const GSP_HOST_KEY = 'EINVOICE_GSP_HOST';

/** The API base, when its host is the one the secret names; else the settings are refused. */
function boundBaseUrl(baseUrl: string, secrets: Readonly<Record<string, string>>): string {
  const bound = (secrets[GSP_HOST_KEY] ?? '').trim().toLowerCase();
  if (!bound || new URL(baseUrl).host.toLowerCase() !== bound) {
    throw new ProviderTestError('config_invalid');
  }
  return baseUrl;
}

/** The adapters, with the HTTP client the GSP's are built and tested with (tests give a fake). */
export function einvoiceAdapters(options: { fetch?: typeof fetch | undefined } = {}) {
  const gsp = (baseUrl: string, secrets: Readonly<Record<string, string>>) =>
    new GspEInvoiceProvider({
      baseUrl,
      // The instance's secrets, read by name when it was built; never logged.
      secrets: async (name) => secrets[name] || undefined,
      fetch: options.fetch,
    });
  return [
    defineAdapter({
      kind: 'einvoice',
      name: 'mock',
      label: 'Mock IRP',
      configSchema: z.strictObject({}),
      secretNames: [MOCK_KEY],
      webhooks: false,
      production: false,
      capabilities: ['cancel', 'fetch'],
      create: ({ secrets, clock }): EInvoiceProvider =>
        new MockEInvoiceProvider(secrets[MOCK_KEY] ?? '', clock),
      async test({ secrets }) {
        if ((secrets[MOCK_KEY] ?? '').length < MIN_SIGNING_KEY) {
          throw new ProviderTestError('secret_missing');
        }
      },
    }),
    defineAdapter({
      kind: 'einvoice',
      name: 'gsp',
      label: 'GSP (NIC e-invoice API)',
      // W1: https to a public host only; the secret names the host its credentials are for.
      configSchema: z.strictObject({ baseUrl: providerUrl() }),
      secretNames: [...Object.values(GSP_SECRET_NAMES), GSP_HOST_KEY],
      webhooks: false,
      production: true,
      capabilities: ['cancel', 'fetch'],
      create: ({ config, secrets }): EInvoiceProvider =>
        gsp(boundBaseUrl(config.baseUrl, secrets), secrets),
      // A fresh token for one registration's IRP user: the client and the user, nothing sent.
      async test({ config, secrets }) {
        const baseUrl = boundBaseUrl(config.baseUrl, secrets);
        try {
          await gsp(baseUrl, secrets).authenticate();
        } catch (error) {
          if (!(error instanceof EInvoiceUnavailable)) {
            throw new ProviderTestError('unexpected_answer');
          }
          if (error.code === 'EINVOICE_CREDENTIALS_REFUSED') {
            throw new ProviderTestError('credentials_refused');
          }
          if (error.code === 'EINVOICE_CREDENTIALS_MISSING') {
            throw new ProviderTestError('secret_missing');
          }
          // Down or no answer is unreachable; an answer it could not read is unexpected.
          throw new ProviderTestError(
            error.message.includes('unreadable') ? 'unexpected_answer' : 'unreachable',
          );
        }
      },
    }),
  ] as readonly AnyAdapter[];
}

export const EINVOICE_ADAPTERS = einvoiceAdapters();
