// Workers' wage payouts (wage-payouts.md §2, §3, W2, W3; FN TP-04): a business's worker's payout
// details sealed as a beneficiary, and one payout a wage line, ever, from the business's own
// account at the provider. Details are opened only to call the provider; never logged, audited or
// answered in full. Without a provider configured every call answers 503.
import { createSealer } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray } from 'drizzle-orm';
import { wageBeneficiaries, wagePayouts } from '../db/schema';
import { audit, type Actor } from '../holds/shared';
import type { PaymentsKeys } from '../releases/submerchants';
import type { WageBeneficiaryDetails, WagePayoutProvider } from './provider';
import { maskDetails } from './rules';

export type WagePayout = typeof wagePayouts.$inferSelect;

const unavailable = () =>
  new AppError(
    'WAGE_PAYOUTS_UNAVAILABLE',
    503,
    'Paying workers is not set up for this deployment yet; record wages paid outside instead.',
  );

export function createWagePayouts(deps: {
  db: Db;
  clock: Clock;
  keys: PaymentsKeys;
  provider?: WagePayoutProvider | undefined;
}) {
  const { db, clock } = deps;
  const sealer = createSealer(deps.keys.dataKey);
  const providerOf = () => {
    if (!deps.provider) throw unavailable();
    return deps.provider;
  };

  const detailsOf = (row: typeof wageBeneficiaries.$inferSelect): WageBeneficiaryDetails => {
    const opened = sealer.open(row.detailsEnc);
    if (row.method === 'upi') return { method: 'upi', vpa: opened };
    const [accountNumber, holderName] = JSON.parse(opened) as [string, string];
    return { method: 'bank', accountNumber, ifsc: row.ifsc!, holderName };
  };

  return {
    /** W2: registers and seals the details, replacing the worker's earlier ones; the mask only. */
    async register(
      payerRef: string,
      workerRef: string,
      details: WageBeneficiaryDetails,
      actor: Actor,
    ): Promise<{ id: string; method: 'upi' | 'bank'; masked: string; ifsc: string | null }> {
      const provider = providerOf();
      const { providerRef } = await provider.register(payerRef, details);
      const masked = maskDetails(details);
      const sealed =
        details.method === 'upi'
          ? sealer.seal(details.vpa)
          : sealer.seal(JSON.stringify([details.accountNumber, details.holderName]));
      const ifsc = details.method === 'bank' ? details.ifsc : null;
      const id = newId('wbn');
      await db.transaction(async (tx) => {
        await tx
          .update(wageBeneficiaries)
          .set({ status: 'replaced' })
          .where(
            and(
              eq(wageBeneficiaries.payerRef, payerRef),
              eq(wageBeneficiaries.workerRef, workerRef),
              eq(wageBeneficiaries.status, 'active'),
            ),
          );
        await tx.insert(wageBeneficiaries).values({
          id,
          payerRef,
          workerRef,
          method: details.method,
          detailsEnc: sealed,
          ifsc,
          masked,
          provider: provider.name,
          providerRef,
          status: 'active',
          createdBy: actor.ref,
          createdAt: clock.now(),
        });
        // W2: ids and the method only, never the details.
        await audit(
          tx,
          actor,
          'payments.wage_beneficiary.registered',
          { type: 'wage_beneficiary', id },
          {
            payerRef,
            workerRef,
            method: details.method,
          },
          clock,
        );
      });
      return { id, method: details.method, masked, ifsc };
    },

    /**
     * W3: pays each line once. A line already paid (or asked) answers its payout as it stands; a
     * beneficiary of another business is refused before anything is sent.
     */
    async pay(
      input: {
        payerRef: string;
        runRef: string;
        lines: { lineRef: string; beneficiaryId: string; amountPaise: bigint }[];
      },
      actor: Actor,
    ): Promise<WagePayout[]> {
      const provider = providerOf();
      const ids = [...new Set(input.lines.map((l) => l.beneficiaryId))];
      const beneficiaries = ids.length
        ? await db
            .select()
            .from(wageBeneficiaries)
            .where(
              and(
                inArray(wageBeneficiaries.id, ids),
                eq(wageBeneficiaries.payerRef, input.payerRef),
              ),
            )
        : [];
      const byId = new Map(beneficiaries.map((b) => [b.id, b]));
      if (byId.size !== ids.length) {
        throw new AppError(
          'BENEFICIARY_UNKNOWN',
          422,
          'A worker’s payout details are not this business’s.',
        );
      }
      const out: WagePayout[] = [];
      for (const line of input.lines) {
        const now = clock.now();
        const [claimed] = await db
          .insert(wagePayouts)
          .values({
            id: newId('wpo'),
            payerRef: input.payerRef,
            runRef: input.runRef,
            lineRef: line.lineRef,
            beneficiaryId: line.beneficiaryId,
            amountPaise: line.amountPaise,
            status: 'processing',
            provider: provider.name,
            createdBy: actor.ref,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: wagePayouts.lineRef })
          .returning();
        if (!claimed) {
          const [prior] = await db
            .select()
            .from(wagePayouts)
            .where(eq(wagePayouts.lineRef, line.lineRef));
          if (
            prior &&
            (prior.payerRef !== input.payerRef || prior.amountPaise !== line.amountPaise)
          ) {
            throw new AppError(
              'PAYOUT_MISMATCH',
              409,
              'This wage line was paid with other details.',
            );
          }
          if (prior?.status !== 'processing' || prior.providerRef !== null) {
            out.push(prior!);
            continue;
          }
        }
        const row =
          claimed ??
          (await db.select().from(wagePayouts).where(eq(wagePayouts.lineRef, line.lineRef)))[0]!;
        const beneficiary = byId.get(row.beneficiaryId)!;
        // The provider is keyed by the payout's own id: a retry after a lost answer pays nothing twice.
        const result = await provider.pay({
          key: row.id,
          payerRef: input.payerRef,
          beneficiaryRef: beneficiary.providerRef,
          amountPaise: row.amountPaise,
          details: detailsOf(beneficiary),
        });
        const [saved] = await db
          .update(wagePayouts)
          .set({
            status: result.status,
            providerRef: result.providerRef,
            failureCode: result.status === 'failed' ? (result.failureCode ?? 'FAILED') : null,
            updatedAt: clock.now(),
          })
          .where(eq(wagePayouts.id, row.id))
          .returning();
        await audit(
          db,
          actor,
          `payments.wage_payout.${result.status}`,
          { type: 'wage_payout', id: row.id },
          {
            payerRef: input.payerRef,
            runRef: input.runRef,
            lineRef: line.lineRef,
            amountPaise: row.amountPaise.toString(),
          },
          clock,
        );
        out.push(saved!);
      }
      return out;
    },

    /** A run's payouts as they stand, the business's own only. */
    ofRun: (payerRef: string, runRef: string): Promise<WagePayout[]> =>
      db
        .select()
        .from(wagePayouts)
        .where(and(eq(wagePayouts.payerRef, payerRef), eq(wagePayouts.runRef, runRef))),
  };
}

export type WagePayouts = ReturnType<typeof createWagePayouts>;
