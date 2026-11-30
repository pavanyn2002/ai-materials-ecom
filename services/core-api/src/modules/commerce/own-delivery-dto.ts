// A supplier's own delivery's request and response shapes (docs/design/own-delivery.md §4, FG-14):
// the code a driver enters, the buyer's codes, the seller's view of them (never a code), and a
// part's challan.
import { z } from 'zod';
import { DELIVERY_CODE_POLICIES, DELIVERY_CODE_STATES } from './delivery-code-rules';
import { When } from './dto';

/** D2: the buyer's code as the driver or seller enters it; checked as the buyer's policy says. */
export const DeliveryCodeFields = {
  deliveryCode: z
    .string()
    .regex(/^\d{6}$/, 'six digits')
    .optional()
    .describe('The buyer’s delivery code, six digits (own-delivery.md D2)'),
};

const Policy = z.enum(DELIVERY_CODE_POLICIES).describe('Whether the buyer’s code is asked for');
const State = z
  .enum(DELIVERY_CODE_STATES)
  .describe('active, locked after five wrong entries, or confirmed');

const CodeState = {
  /** The whole order's id, or the part's (`odp_…`). */
  targetId: z.string(),
  /** The part's number; null for the whole order. */
  seq: z.number().int().nullable(),
  state: State,
  attemptsLeft: z.number().int().min(0),
  issuesLeft: z.number().int().min(0),
  confirmedAt: When.nullable(),
};

/** The buyer's own codes, one per delivery still to hand over; a locked one shows no digits. */
export const BuyerDeliveryCodesDto = z.object({
  policy: Policy,
  codes: z.array(
    z.object({
      ...CodeState,
      code: z
        .string()
        .regex(/^\d{6}$/)
        .nullable(),
    }),
  ),
});

/** The seller's view: each pending delivery's code state, never the code. */
export const SellerDeliveryCodesDto = z.object({
  policy: Policy,
  codes: z.array(z.object(CodeState)),
});

export const DeliveryCodeStateDto = z.object({
  state: State,
  attemptsLeft: z.number().int().min(0),
  issuesLeft: z.number().int().min(0),
  confirmedAt: When.nullable(),
});

/** C4: a part's challan, its number and the page to print. */
export const ChallanDto = z.object({
  number: z.string(),
  issuedAt: When,
  html: z.string().describe('The challan as a self-contained page to print'),
});
