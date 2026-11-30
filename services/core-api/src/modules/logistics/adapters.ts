// The carriers this release ships (docs/design/logistics.md §6, adaptability.md §8): the mock until
// a logistics partner is chosen at procurement (Q1), refused in production. A provider instance
// names one; LOGISTICS_PROVIDER stays the default while no instance is in force.
import { defineAdapter, ProviderTestError } from '@platform/kernel/providers';
import { z } from 'zod';
import { mockLogistics } from './mock';
import type { LogisticsProvider } from './provider';

/** As config.ts asks of LOGISTICS_WEBHOOK_SECRET. */
const MIN_WEBHOOK_SECRET = 20;

export const LOGISTICS_ADAPTERS = [
  defineAdapter({
    kind: 'logistics',
    name: 'mock',
    label: 'Mock carrier',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: true,
    production: false,
    capabilities: ['eway_bills', 'pickup_codes'],
    create: ({ webhookSecret, clock }): LogisticsProvider =>
      mockLogistics({ secret: webhookSecret ?? '', clock }),
    async test({ webhookSecret }) {
      if (!webhookSecret || webhookSecret.length < MIN_WEBHOOK_SECRET) {
        throw new ProviderTestError('secret_missing');
      }
    },
  }),
];
