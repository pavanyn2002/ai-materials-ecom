// GST services adapters this release ships (gst-services.md, D36; adaptability.md §8): GSTIN
// look-ups and sellers' e-way bills; the mock until procurement, refused in production.
// GST_PROVIDER stays the default while no provider instance is in force.
import { defineAdapter } from '@platform/kernel/providers';
import { z } from 'zod';
import { mockGstServices } from './mock';
import type { GstServices } from './provider';

export const GST_ADAPTERS = [
  defineAdapter({
    kind: 'gst_lookup',
    name: 'mock',
    label: 'Mock GST services',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: false,
    production: false,
    capabilities: ['gstin_lookup', 'eway_bills'],
    create: ({ clock }): GstServices => mockGstServices(clock),
    async test() {},
  }),
];
