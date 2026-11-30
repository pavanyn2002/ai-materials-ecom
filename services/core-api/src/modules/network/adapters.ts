// Verification adapters this release ships (docs/design/network.md §6, adaptability.md §8): the
// mock until D17 procurement, refused in production. VERIFICATION_PROVIDER stays the default
// while no provider instance is in force.
import { defineAdapter } from '@platform/kernel/providers';
import { z } from 'zod';
import { mockVerificationProvider, type VerificationProvider } from './provider';

export const VERIFICATION_ADAPTERS = [
  defineAdapter({
    kind: 'verification',
    name: 'mock',
    label: 'Mock verification',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: false,
    production: false,
    capabilities: ['pan', 'gstin', 'background_checks'],
    create: (): VerificationProvider => mockVerificationProvider(),
    async test() {},
  }),
];
