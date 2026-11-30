// The product page's forms: its state, with a reason (a take-down's is required and audited), and
// every seller's offer of its variants with Ops' take-down or restore (marketplace-operations.md
// §3, M2), and its warranty terms (warranties.md §2). Each has its own anchor so a refusal comes
// back to it.
// In the admin's look (TF-UI-40): kit cards carrying the anchors, the take-down in its row.
import { CHECK, CHECK_BOX, CODE, FIELDSET, HINT, LEGEND, cn } from '../../../../../components/ds';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  TableScroll,
  TextArea,
} from '../../../../../components/kit';
import {
  MAX_REASON,
  PRODUCT_MOVE,
  productMoves,
  type OfferRow,
  type ProductStatus,
} from '../../../../../lib/catalogue';
import { WarrantyFields } from '../../../../../components/warranty-fields';
import { warrantyText } from '../../../../../lib/warranty-terms';
import { changeProductStatus, restoreOffer, saveProductWarranty, takeDownOffer } from './actions';
import { mergeProduct } from '../../duplicates/actions';

/** A card a refusal comes back to: clear of the page's top when scrolled to. */
// i18n-ignore: class names
export const ANCHOR = 'scroll-mt-6';

/** A card's form: its fields the card's width, one under the other, the button last at its own. */
// i18n-ignore: class names
export const CARD_FORM = 'flex min-w-0 flex-col gap-4 [&>button]:self-start';

/** Warranty terms (warranties.md §2), copied into each customer's warranty at delivery. */
export function WarrantyCard({
  productId,
  version,
  months,
  terms,
  canManage,
}: {
  productId: string;
  version: number;
  months: number | null;
  terms: string | null;
  canManage: boolean;
}) {
  return (
    <Card
      id="warranty"
      className={ANCHOR}
      title="Warranty"
      description={`Customers find it in their warranty wallet once delivered. Now: ${warrantyText({ warrantyMonths: months })}.`}
    >
      {canManage ? (
        <form action={saveProductWarranty} className={CARD_FORM}>
          <input type="hidden" name="productId" value={productId} />
          <input type="hidden" name="version" value={version} />
          <WarrantyFields id="product-warranty" months={months} terms={terms} />
          <Button type="submit">Save warranty</Button>
        </form>
      ) : terms ? (
        <p className="text-sm leading-relaxed text-ink">{terms}</p>
      ) : null}
    </Card>
  );
}

export function StatusCard({
  productId,
  status,
  canManage,
}: {
  productId: string;
  status: ProductStatus;
  canManage: boolean;
}) {
  return (
    <Card
      id="status"
      className={ANCHOR}
      title="Change state"
      description="Recorded in the audit with your name and the reason."
    >
      {canManage ? (
        <form action={changeProductStatus} className={CARD_FORM}>
          <input type="hidden" name="productId" value={productId} />
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>Move to</legend>
            {productMoves(status).map((to) => (
              <label key={to} className={CHECK}>
                <input type="radio" name="status" value={to} required className={CHECK_BOX} />
                <span>
                  {PRODUCT_MOVE[to].label}: {PRODUCT_MOVE[to].hint}
                </span>
              </label>
            ))}
          </fieldset>
          <TextArea
            label={
              status === 'active'
                ? 'Reason (required to archive a live product: a take-down; kept in the audit)'
                : 'Reason (optional; kept in the audit)'
            }
            name="reason"
            minLength={3}
            maxLength={MAX_REASON}
            rows={3}
          />
          <Button type="submit">Change state</Button>
        </form>
      ) : (
        <p className={HINT}>Your role can see this product but not change it.</p>
      )}
    </Card>
  );
}

/** A row's own form: its field and button side by side from a tablet up. */
// i18n-ignore: class names
const ROW_FORM = 'flex min-w-56 flex-col items-start gap-2 sm:flex-row sm:items-end';

function TakeDown({ productId, row }: { productId: string; row: OfferRow }) {
  if (row.blocked) {
    return (
      <form action={restoreOffer} className={ROW_FORM}>
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="offerId" value={row.id} />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          aria-label={`Restore ${row.sku} from ${row.seller}`}
        >
          Restore
        </Button>
      </form>
    );
  }
  return (
    <form action={takeDownOffer} className={ROW_FORM}>
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="offerId" value={row.id} />
      <Input
        label={`Why take ${row.sku} down`}
        name="reason"
        required
        minLength={3}
        maxLength={MAX_REASON}
        autoComplete="off"
        fieldClassName="w-full sm:w-56"
      />
      <Button type="submit" variant="danger" size="sm" className="shrink-0">
        Take down
      </Button>
    </form>
  );
}

/** Every seller's offer of this product's variants, each with its take-down (M2). */
export function OffersCard({
  productId,
  rows,
  canTakeDown,
}: {
  productId: string;
  rows: OfferRow[] | null;
  canTakeDown: boolean;
}) {
  return (
    <Card
      id="offers"
      className={ANCHOR}
      title="Sellers’ offers"
      description="A taken-down offer is out of the buy box and cannot be bought until Ops restore it, whatever its seller sets. The seller sees the reason."
      flush
    >
      {rows === null ? (
        <EmptyState title="Offers did not load" body="Refresh the page in a moment." />
      ) : rows.length === 0 ? (
        <EmptyState title="No offers" body="No seller offers this product’s variants yet." />
      ) : (
        <TableScroll label={`Sellers’ offers: ${rows.length}`}>
          <table>
            <caption>Sellers’ offers: {rows.length}</caption>
            <thead>
              <tr>
                <th scope="col">Seller</th>
                <th scope="col">SKU</th>
                <th scope="col">From</th>
                <th scope="col" data-align="end">
                  Price
                </th>
                <th scope="col">Stock</th>
                <th scope="col">State</th>
                {canTakeDown && <th scope="col">Take-down</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.seller}</td>
                  <td>
                    <code className={CODE}>{row.sku}</code>
                  </td>
                  <td>{row.place}</td>
                  <td data-align="end">{row.price}</td>
                  <td>{row.stock}</td>
                  <td>
                    {row.blocked ? (
                      <div className="flex flex-col items-start gap-1">
                        <Badge tone="danger">Taken down</Badge>
                        <p className={cn(HINT, 'min-w-40')}>
                          {row.blocked.at}: {row.blocked.reason}
                        </p>
                      </div>
                    ) : (
                      row.sellerState
                    )}
                  </td>
                  {canTakeDown && (
                    <td>
                      <TakeDown productId={productId} row={row} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}

/**
 * A duplicate of this product merged into it (buyer-extras.md DL12, DL13; FG-13): its id or its
 * page; what moved shows on this page after.
 */
export function MergeCard({
  productId,
  outcome,
}: {
  productId: string;
  outcome?: string | undefined;
}) {
  return (
    <Card
      id="merge"
      className={ANCHOR}
      title="Merge a duplicate into this product"
      description="Its variants, offers and links move here, a variant this product already has is discontinued, and its page redirects here. A merge cannot be undone."
    >
      {outcome ? <p className={HINT}>{outcome}</p> : null}
      <form action={mergeProduct} className={CARD_FORM}>
        <input type="hidden" name="keptId" value={productId} />
        <input type="hidden" name="from" value="product" />
        <Input
          label="The duplicate (its id or page)"
          name="duplicateId"
          required
          placeholder="prd_…"
        />
        <Button type="submit" variant="secondary" size="sm">
          Merge into this product
        </Button>
      </form>
    </Card>
  );
}
