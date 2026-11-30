// A product proposal's fields (marketplace-operations.md §2): the brand and model as on the box,
// the name for the catalogue, what helps our catalogue team find it, and the seller's photos of it
// (operations-gaps.md §3), all optional but the first two. Shared by the proposals page and the
// upload report's rows; no state of its own but the photo picker's. In the app's look (TF-UI-40):
// native fields at the hub's 40 px, side by side from `sm`. Sits inside a `data-ds` root.
import type { CategoryRow } from '../lib/categories';
import { MAX_PROPOSAL_PHOTOS, PROPOSAL_LIMITS, type ProposalDraft } from '../lib/proposals';
import { FIELD, FIELD_ROW, HINT, HUB_CONTROL, cn } from './ds';
import { PhotoPicker } from './photo-picker';

export type CategoryChoice = Pick<CategoryRow, 'id' | 'name' | 'depth'>;

export function ProposalFields({
  categories,
  draft,
  maxPhotos = MAX_PROPOSAL_PHOTOS,
}: {
  categories: readonly CategoryChoice[];
  draft?: ProposalDraft | undefined;
  /** `catalogue.proposals.max_photos` in force; the shipped value where none is passed. */
  maxPhotos?: number;
}) {
  return (
    <>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Brand</span>
          <input
            name="brand"
            required
            maxLength={PROPOSAL_LIMITS.brand}
            autoComplete="off"
            defaultValue={draft?.brand ?? ''}
            className={HUB_CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>Model or product name</span>
          <input
            name="model"
            required
            maxLength={PROPOSAL_LIMITS.model}
            autoComplete="off"
            defaultValue={draft?.model ?? ''}
            className={HUB_CONTROL}
          />
          <small className={HINT}>As on the box.</small>
        </label>
      </div>
      <label className={FIELD}>
        <span>Name for the catalogue (optional)</span>
        <input
          name="title"
          maxLength={PROPOSAL_LIMITS.title}
          autoComplete="off"
          defaultValue={draft?.title ?? ''}
          className={HUB_CONTROL}
        />
        <small className={HINT}>Empty: the brand and model.</small>
      </label>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Category (your best guess)</span>
          <select name="categoryId" defaultValue="" className={HUB_CONTROL}>
            <option value="">Not sure</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {'· '.repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>HSN (optional)</span>
          <input
            name="hsn"
            inputMode="numeric"
            maxLength={12}
            autoComplete="off"
            className={HUB_CONTROL}
          />
          <small className={HINT}>4, 6 or 8 digits, from your invoice.</small>
        </label>
        <label className={FIELD}>
          <span>Barcode, GTIN (optional)</span>
          <input
            name="gtin"
            inputMode="numeric"
            maxLength={20}
            autoComplete="off"
            defaultValue={draft?.gtin ?? ''}
            className={HUB_CONTROL}
          />
        </label>
      </div>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>BIS licence or registration</span>
          <input
            name="bisNumber"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            placeholder="CM/L-1234567890"
            className={HUB_CONTROL}
          />
          <small className={HINT}>
            Needed for goods under a BIS Quality Control Order, such as cement, steel bars, wires,
            plywood and LED lights: as on the certificate.
          </small>
        </label>
        <label className={FIELD}>
          <span>BIS licence valid until</span>
          <input name="bisValidUntil" type="date" className={HUB_CONTROL} />
        </label>
      </div>
      <label className={FIELD}>
        <span>Note for our catalogue team (optional)</span>
        <textarea
          name="note"
          rows={3}
          maxLength={PROPOSAL_LIMITS.note}
          placeholder="Sizes and finishes you stock, or where the maker lists it."
          className={cn(HUB_CONTROL, 'min-h-20')}
        />
      </label>
      <PhotoPicker
        label={`Photos of the product (optional, up to ${maxPhotos})`}
        max={maxPhotos}
        kind="product"
        hint="Only your business and our catalogue team see them. If we add the product, we may use them as its pictures."
      />
    </>
  );
}
