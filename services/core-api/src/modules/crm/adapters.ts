// Ad lead forms and call tracking adapters this release ships (docs/design/crm.md §11,
// adaptability.md §8): mocks until voice and ad-platform procurement (Q3), refused in production.
// LEAD_ADS_PROVIDER and CALL_PROVIDER stay the defaults while no provider instance is in force.
import { defineAdapter, ProviderTestError } from '@platform/kernel/providers';
import { z } from 'zod';
import {
  mockCallTracking,
  mockLeadAds,
  type CallTrackingProvider,
  type LeadAdsProvider,
} from './providers';

/** As config.ts asks of the webhook secrets. */
const MIN_WEBHOOK_SECRET = 20;

async function webhookSecretTest({ webhookSecret }: { webhookSecret: string | null }) {
  if (!webhookSecret || webhookSecret.length < MIN_WEBHOOK_SECRET) {
    throw new ProviderTestError('secret_missing');
  }
}

export const CRM_ADAPTERS = [
  defineAdapter({
    kind: 'lead_ads',
    name: 'mock',
    label: 'Mock lead forms',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: true,
    production: false,
    capabilities: [],
    create: ({ webhookSecret }): LeadAdsProvider => mockLeadAds(webhookSecret ?? ''),
    test: webhookSecretTest,
  }),
  defineAdapter({
    kind: 'call',
    name: 'mock',
    label: 'Mock call tracking',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: true,
    production: false,
    capabilities: [],
    create: ({ webhookSecret }): CallTrackingProvider => mockCallTracking(webhookSecret ?? ''),
    test: webhookSecretTest,
  }),
];
