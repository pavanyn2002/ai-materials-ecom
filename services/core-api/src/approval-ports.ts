// Carrying an approved request out (docs/design/adaptability.md §6.2, D-ADAPT-10): once an
// approval's last step approves, the owning module's own transition runs again with the request's
// values, as the last approver; its gate finds the approval and uses it up in that transaction.
// The module's coded checks (SVC-8, the plan rules, the shortlist, the terms) all run again.
// Wired in app.ts, so the customise module imports no other module.
import {
  AppError,
  assertPartOn,
  DEFAULT_EDITION,
  type Edition,
  type EditionPart,
} from '@platform/kernel';
import { PROPOSAL_ACCEPT, type CatalogueService } from './modules/catalogue';
import type { ApprovalCarryOut } from './modules/customise';
import {
  SELLER_CATEGORY_APPROVE,
  VENDOR_ACTIVATE,
  type NetworkService,
  type SellerHub,
} from './modules/network';
import { PROMOTION_ACTIVATE, type Promotions } from './modules/pricing';
import { featureOff } from './edition-links';
import type { ProductApprovals } from './editions/readers';

type Payload = Record<string, unknown>;

/**
 * The part each shared process carries out in (editions.md §5 L18): with that part off, an
 * approved request is refused rather than carried out; its instance stays (E2). Each product names
 * its own processes' parts (`ProductApprovals`).
 */
const PROCESS_PARTS: ReadonlyMap<string, EditionPart> = new Map<string, EditionPart>([
  [PROMOTION_ACTIVATE.process, 'pricing.promotions'],
  [SELLER_CATEGORY_APPROVE.process, 'network.sellers'],
  [PROPOSAL_ACCEPT.process, 'catalogue.products'],
]);
const text = (p: Payload, key: string) => String(p[key]);

/**
 * The shared processes carried out here, each product's by its own readers (editions.md §4.2). A
 * process neither the shared modules nor a product on knows is, outside Combined, the absent
 * product's: refused with `FEATURE_OFF` (L18).
 */
export function approvalCarryOut(
  m: {
    promotions: () => Promotions;
    network: () => NetworkService;
    sellerHub: () => SellerHub;
    catalogue: () => CatalogueService;
    goods: () => ProductApprovals;
    work: () => ProductApprovals;
  },
  edition: Edition = DEFAULT_EDITION,
): ApprovalCarryOut {
  return async (instance, approver) => {
    const shared = PROCESS_PARTS.get(instance.process);
    if (shared) assertPartOn(edition, shared);
    const p = instance.payload;
    const staff = { type: 'staff' as const, id: approver.id, requestId: approver.requestId };
    switch (instance.process) {
      case PROMOTION_ACTIVATE.process: {
        const by = { userId: approver.id, requestId: approver.requestId };
        // A running promotion's budget raised (its name and end with it), or a draft going live.
        const running = p.running as
          { name: string; endsAt: string; budgetPaise: string } | undefined;
        if (running) {
          return m.promotions().updateRunning(
            instance.subjectId,
            {
              name: running.name,
              endsAt: new Date(running.endsAt),
              budgetPaise: BigInt(running.budgetPaise),
            },
            Number(p.version),
            by,
          );
        }
        return m.promotions().move(instance.subjectId, 'activate', Number(p.version), by);
      }
      case VENDOR_ACTIVATE.process:
        return m
          .network()
          .decide(
            text(p, 'orgId'),
            'approve',
            text(p, 'note'),
            staff,
            p.options as Parameters<NetworkService['decide']>[4],
          );
      case SELLER_CATEGORY_APPROVE.process:
        return m
          .sellerHub()
          .categories.decide(
            text(p, 'orgId'),
            text(p, 'categoryId'),
            'approve',
            text(p, 'note'),
            staff,
          );
      case PROPOSAL_ACCEPT.process:
        return m
          .catalogue()
          .proposals.accept(
            instance.subjectId,
            p.acceptance as Parameters<CatalogueService['proposals']['accept']>[1],
            { userId: approver.id, requestId: approver.requestId },
          );
      default:
        break;
    }
    for (const product of [m.goods(), m.work()]) {
      const part = product.parts.get(instance.process);
      if (part === undefined) continue;
      assertPartOn(edition, part);
      return product.carryOut(instance, approver);
    }
    if (edition !== 'combined') throw featureOff(edition === 'materials' ? 'projects' : 'commerce');
    throw new AppError(
      'APPROVAL_PROCESS_UNKNOWN',
      409,
      `${instance.process} is not carried out by this release.`,
    );
  };
}
