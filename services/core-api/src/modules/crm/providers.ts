// Ad lead-form and call-tracking providers (docs/design/crm.md §11). Each verifies its webhook over
// the exact bytes and turns it into records the CRM ingests; the mocks stand in until procurement.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

type Headers = Record<string, string | string[] | undefined>;

/** A lead from an ad platform's form. */
export const AdLead = z.object({
  leadRef: z.string().min(1).max(100),
  platform: z.enum(['meta', 'google']),
  phone: z.string().min(8).max(20),
  name: z.string().trim().min(1).max(120).optional(),
  email: z.email().max(200).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  serviceCode: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/)
    .optional(),
  campaign: z.string().max(200).nullable(),
  at: z.iso.datetime(),
});
export type AdLead = z.infer<typeof AdLead>;

/** A finished call on a tracked number. */
export const CallRecord = z.object({
  callRef: z.string().min(1).max(100),
  direction: z.enum(['inbound', 'outbound']),
  /** The customer's number, whichever way the call went. */
  customer: z.string().min(8).max(20),
  status: z.enum(['answered', 'missed']),
  durationSeconds: z.number().int().min(0).max(86_400),
  /** The agent who took or made the call, when the provider knows. */
  agentUserId: z
    .string()
    .regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/)
    .nullable(),
  at: z.iso.datetime(),
});
export type CallRecord = z.infer<typeof CallRecord>;

export interface WebhookProvider<T> {
  name: string;
  verify(rawBody: string, headers: Headers): boolean;
  /** Throws when the body is not valid. */
  parse(rawBody: string): T[];
}
export type LeadAdsProvider = WebhookProvider<AdLead>;
export type CallTrackingProvider = WebhookProvider<CallRecord>;

/** A mock that signs with `x-mock-signature`, HMAC-SHA256 of the body in hex. */
function mockProvider<T>(item: z.ZodType<T>, secret: string) {
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('hex');
  return {
    name: 'mock',
    verify(rawBody: string, headers: Headers) {
      const given = headers['x-mock-signature'];
      if (typeof given !== 'string') return false;
      const expected = Buffer.from(sign(rawBody), 'hex');
      const actual = Buffer.from(given, 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
    parse(rawBody: string): T[] {
      return z.object({ items: z.array(item).max(100) }).parse(JSON.parse(rawBody)).items;
    },
    /** A signed body and its headers, as the provider would post them. */
    webhook(items: T[]) {
      const body = JSON.stringify({ items });
      return {
        body,
        headers: { 'content-type': 'application/json', 'x-mock-signature': sign(body) },
      };
    },
  };
}

export const mockLeadAds = (secret: string) => mockProvider(AdLead, secret);
export const mockCallTracking = (secret: string) => mockProvider(CallRecord, secret);
