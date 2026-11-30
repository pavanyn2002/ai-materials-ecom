// The GSTIN lookup (docs/design/gst-services.md §3): anyone signed in may fill an application from
// the GST records. Each lookup costs at the provider, so each person has a small allowance:
// 30 an hour (R2-70, AFT-1; 20 a minute allowed 28,800 paid lookups a day to one account).
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { GstServicesUnavailableError, type GstServices } from './provider';

/** A GSTIN as the GST portal issues it (network rules use the same pattern). */
export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * Each person's allowance, not each address's: the apps call from their servers, so many people
 * share one address. Authz has named the principal before the limiter runs.
 */
const SIGNED_IN = {
  auth: { authenticated: true, kinds: ['user', 'staff'] },
  rateLimit: {
    max: 30,
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `gst:${principal.userId}` : request.ip;
    },
  },
} as const;

const Record = z.object({
  gstin: z.string(),
  status: z.enum(['active', 'cancelled', 'suspended', 'not_found']),
  legalName: z.string().nullable(),
  tradeName: z.string().nullable(),
  address: z
    .object({
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      state: z.string(),
      pincode: z.string(),
    })
    .nullable(),
  stateCode: z.string().nullable(),
});

export function registerGstRoutes(app: ZodApp, gst: GstServices): void {
  app.get(
    '/v1/gst/gstins/:gstin',
    {
      config: SIGNED_IN,
      schema: {
        operationId: 'lookupGstin',
        tags: ['gst'],
        params: z.object({ gstin: z.string().regex(GSTIN, 'a GSTIN') }),
        response: { 200: Record },
      },
    },
    async (request) => {
      try {
        return { gstin: request.params.gstin, ...(await gst.lookupGstin(request.params.gstin)) };
      } catch (error) {
        if (error instanceof GstServicesUnavailableError) {
          throw new AppError(
            'GST_SERVICES_UNAVAILABLE',
            503,
            'The GST records are unavailable for a moment; type the details, or try again.',
          );
        }
        throw error;
      }
    },
  );
}
