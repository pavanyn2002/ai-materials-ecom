// The adapter contract itself, where the starter does not reach: an adapter that takes webhooks
// and keeps no other secret in its body, and the helpers the contract is built from, including
// that it would catch an adapter that does not meet it.
import {
  defineAdapter,
  ProviderTestError,
  SecretMissingError,
  WEBHOOK_SECRET_KEY,
  type AnyAdapter,
} from '@platform/kernel/providers';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CONTRACT_INSTANCE,
  contractSecret,
  contractSecretRef,
  contractTest,
  describeAdapterContract,
  fakeSecrets,
  leaksSecret,
  withoutKey,
  type AdapterContractOptions,
} from '../src/adapter-contract';

const TOKEN = 'carrier-token-right-01';
const WEBHOOK = 'carrier-webhook-signing-secret-0001';

/** A carrier that takes signed tracking webhooks and checks its token at the test. */
const carrier = defineAdapter({
  kind: 'logistics',
  name: 'example-carrier',
  label: 'Example carrier',
  configSchema: z.strictObject({ accountId: z.string().regex(/^[a-z0-9-]{3,40}$/) }),
  secretNames: ['TOKEN'],
  webhooks: true,
  production: true,
  capabilities: ['tracking_webhooks'],
  create: ({ config, webhookSecret }) => ({
    account: config.accountId,
    signs: webhookSecret !== null,
  }),
  async test({ secrets }) {
    if (secrets.TOKEN !== TOKEN) throw new ProviderTestError('credentials_refused');
  },
}) as AnyAdapter;

const carrierOptions: AdapterContractOptions = {
  adapter: carrier,
  config: { accountId: 'acct-1' },
  secrets: { TOKEN },
  webhookSecret: WEBHOOK,
  wrongSecrets: { TOKEN: 'carrier-token-wrong-02' },
  badConfig: { accountId: 'Not An Id' },
};

describeAdapterContract(carrierOptions);

describe('the contract helpers', () => {
  it('names the secret under the environment, the kind and the instance', () => {
    expect(contractSecretRef('sms')).toBe(`staging/providers/sms/${CONTRACT_INSTANCE}`);
    expect(contractSecretRef('email', 'second', 'production')).toBe(
      'production/providers/email/second',
    );
  });

  it('reads fixed secrets by name, a copy each time, and misses an unknown name', async () => {
    const port = fakeSecrets({ 'staging/providers/sms/a': { KEY: 'one' } });
    const first = await port.read('staging/providers/sms/a');
    expect(first).toEqual({ KEY: 'one' });
    (first as Record<string, string>).KEY = 'changed';
    await expect(port.read('staging/providers/sms/a')).resolves.toEqual({ KEY: 'one' });
    await expect(port.read('staging/providers/sms/b')).rejects.toBeInstanceOf(SecretMissingError);
    await expect(port.read('toString')).rejects.toBeInstanceOf(SecretMissingError);
  });

  it('holds the webhook secret in the instance secret only when one is given', () => {
    expect(contractSecret(carrierOptions)).toEqual({ TOKEN, [WEBHOOK_SECRET_KEY]: WEBHOOK });
    expect(contractSecret({ adapter: carrier, config: {} })).toEqual({});
    expect(withoutKey({ A: '1', B: '2' }, 'A')).toEqual({ B: '2' });
  });

  it('finds a secret value in a text, ignoring empty values', () => {
    expect(leaksSecret(`token ${TOKEN} refused`, { TOKEN })).toBe(true);
    expect(leaksSecret('token refused', { TOKEN }, { OTHER: '' })).toBe(false);
    expect(leaksSecret('anything')).toBe(false);
  });
});

describe('what the contract catches', () => {
  it('a webhook-taking adapter tested without its webhook secret', async () => {
    const { webhookSecret: _omitted, ...withoutWebhook } = carrierOptions;
    await expect(contractTest(withoutWebhook)).resolves.toEqual({
      ok: false,
      reason: 'secret_missing',
    });
  });

  it('a stand-in offered for production', async () => {
    const standIn = { ...carrier, name: 'example-stand-in', production: false };
    await expect(
      contractTest({ ...carrierOptions, adapter: standIn }, { production: true }),
    ).resolves.toEqual({ ok: false, reason: 'not_for_production' });
  });

  it('an adapter whose test throws a raw error: the answer is failed, never its text', async () => {
    const leaky = {
      ...carrier,
      test: async () => {
        throw new Error(`provider said no to ${TOKEN}`);
      },
    };
    const result = await contractTest({ ...carrierOptions, adapter: leaky });
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(leaksSecret(JSON.stringify(result), { TOKEN })).toBe(false);
  });
});
