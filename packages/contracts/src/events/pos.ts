// Seller POS events (core-api pos module, docs/design/seller-pos.md §5). Ids, the bill's time and
// amounts only: a bill's customer name, phone and GSTIN never travel.
import { z } from 'zod';
import { defineEvent } from './define-event';

/**
 * A counter bill was recorded (P3), once: a replayed sync raises nothing. POS adoption
 * (kpis.md §1.1, R2-69) counts it in the IST day it was billed, not synced.
 */
export const PosBillRecordedV1 = defineEvent(
  'pos.bill.recorded.v1',
  z.object({
    billId: z.string().startsWith('pbl_'),
    sellerOrgId: z.string().startsWith('org_'),
    locationId: z.string().startsWith('slo_'),
    deviceId: z.string().startsWith('pdv_'),
    billedAt: z.iso.datetime(),
    totalPaise: z.string().regex(/^\d+$/),
    lines: z.number().int().min(1),
  }),
);
