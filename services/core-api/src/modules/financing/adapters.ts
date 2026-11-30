// Lending partners this release ships (docs/design/financing.md §6, adaptability.md §8): the mock
// until procurement (Q1), refused in production. LENDING_PROVIDER stays the default while no
// provider instance is in force.
import { defineAdapter, ProviderTestError } from '@platform/kernel/providers';
import { z } from 'zod';
import { instalmentPaise } from '../pricing';
import { mockLendingPartner, type LendingPartner } from './lending';

/** As config.ts asks of LENDING_WEBHOOK_SECRET. */
const MIN_WEBHOOK_SECRET = 20;

export const LENDER_ADAPTERS = [
  defineAdapter({
    kind: 'lender',
    name: 'mock',
    label: 'Mock lender',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: true,
    production: false,
    capabilities: ['project_loans', 'trade_credit', 'working_capital'],
    create: ({ webhookSecret, clock }): LendingPartner =>
      mockLendingPartner(webhookSecret ?? '', {
        now: () => clock.now(),
        instalment: instalmentPaise,
      }),
    async test({ webhookSecret }) {
      if (!webhookSecret || webhookSecret.length < MIN_WEBHOOK_SECRET) {
        throw new ProviderTestError('secret_missing');
      }
    },
  }),
];
