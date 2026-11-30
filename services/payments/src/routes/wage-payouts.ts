// Workers' wage payouts over HTTP (wage-payouts.md §3; FN TP-04): core-api, as a service, registers
// a worker's payout details and pays an approved wage run's lines; each line is paid once (W3).
// The details are taken here and never answered: only their mask.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import type { WagePayout, WagePayouts } from '../wage-payouts/service';
import { ACCOUNT_NUMBER, IFSC, VPA } from '../wage-payouts/rules';
import { actor } from './dto';

const tags = ['wage-payouts'];
const AUTH = { auth: { permission: 'payments:wage_payouts:write', kinds: ['service'] } } as const;
const Ref = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const Paise = z.string().regex(/^[1-9]\d{0,14}$/);

const Details = z.discriminatedUnion('method', [
  z.object({ method: z.literal('upi'), vpa: z.string().trim().regex(VPA) }),
  z.object({
    method: z.literal('bank'),
    accountNumber: z.string().trim().regex(ACCOUNT_NUMBER),
    ifsc: z.string().trim().toUpperCase().regex(IFSC),
    holderName: z.string().trim().min(2).max(100),
  }),
]);

const PayoutDto = z.object({
  id: z.string(),
  lineRef: z.string(),
  amountPaise: z.string(),
  status: z
    .enum(['processing', 'paid', 'failed'])
    .describe('processing at the provider, paid to the worker, or failed (with its code)'),
  failureCode: z.string().nullable(),
  updatedAt: z.string(),
});
const out = (p: WagePayout) => ({
  id: p.id,
  lineRef: p.lineRef,
  amountPaise: p.amountPaise.toString(),
  status: p.status,
  failureCode: p.failureCode,
  updatedAt: p.updatedAt.toISOString(),
});

export function registerWagePayoutRoutes(app: ZodApp, payouts: WagePayouts): void {
  app.post(
    '/v1/wage-beneficiaries',
    {
      config: AUTH,
      schema: {
        operationId: 'registerWageBeneficiary',
        tags,
        body: z.object({ payerRef: Ref('org'), workerRef: Ref('lpf'), details: Details }),
        response: {
          201: z.object({
            id: z.string(),
            method: z.enum(['upi', 'bank']),
            masked: z.string(),
            ifsc: z.string().nullable(),
          }),
        },
      },
    },
    async (request, reply) => {
      const { payerRef, workerRef, details } = request.body;
      return reply
        .code(201)
        .send(await payouts.register(payerRef, workerRef, details, actor(request)));
    },
  );

  app.post(
    '/v1/wage-payouts',
    {
      config: AUTH,
      schema: {
        operationId: 'payWageLines',
        tags,
        body: z.object({
          payerRef: Ref('org'),
          runRef: Ref('lwr'),
          lines: z
            .array(z.object({ lineRef: Ref('lwl'), beneficiaryId: Ref('wbn'), amountPaise: Paise }))
            .min(1)
            .max(500),
        }),
        response: { 200: z.object({ payouts: z.array(PayoutDto) }) },
      },
    },
    async (request) => {
      const { payerRef, runRef, lines } = request.body;
      const paid = await payouts.pay(
        {
          payerRef,
          runRef,
          lines: lines.map((l) => ({ ...l, amountPaise: BigInt(l.amountPaise) })),
        },
        actor(request),
      );
      return { payouts: paid.map(out) };
    },
  );

  app.get(
    '/v1/wage-payouts',
    {
      config: AUTH,
      schema: {
        operationId: 'wagePayoutsOfRun',
        tags,
        querystring: z.object({ payerRef: Ref('org'), runRef: Ref('lwr') }),
        response: { 200: z.object({ payouts: z.array(PayoutDto) }) },
      },
    },
    async (request) => ({
      payouts: (await payouts.ofRun(request.query.payerRef, request.query.runRef)).map(out),
    }),
  );
}
