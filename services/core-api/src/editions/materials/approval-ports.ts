// Materials' approved requests carried out (adaptability.md §6.2, D-ADAPT-10; src/approval-ports.ts
// carries out the shared ones and asks each product for its own): an ad campaign approved and a
// goodwill refund, each by the owning module's own transition as the approver.
import type { EditionPart } from '@platform/kernel';
import { CAMPAIGN_APPROVE, type Ads } from '../../modules/ads';
import { GOODWILL_REFUND, type Commerce } from '../../modules/commerce';
import type { ProductApprovals } from '../readers';

type Payload = Record<string, unknown>;
const text = (p: Payload, key: string) => String(p[key]);

export function materialsApprovals(m: {
  ads: () => Ads;
  commerce: () => Commerce;
}): ProductApprovals {
  return {
    // The part each process carries out in (editions.md §5 L18).
    parts: new Map<string, EditionPart>([
      [CAMPAIGN_APPROVE.process, 'ads'],
      [GOODWILL_REFUND.process, 'commerce'],
    ]),
    async carryOut(instance, approver) {
      const p = instance.payload;
      const staff = { type: 'staff' as const, id: approver.id, requestId: approver.requestId };
      switch (instance.process) {
        case CAMPAIGN_APPROVE.process:
          return m.ads().campaigns.move(instance.subjectId, 'approve', Number(p.version), staff, {
            note: (p.note as string | null) ?? null,
          });
        case GOODWILL_REFUND.process:
          return m.commerce().work.resolveClaim(
            text(p, 'orderId'),
            {
              outcome: 'refund',
              lines: (p.lines ?? undefined) as
                Parameters<Commerce['work']['resolveClaim']>[1]['lines'] | undefined,
              note: text(p, 'note'),
            },
            staff,
          );
        default:
          return undefined;
      }
    },
  };
}
