// Pieces the Customise pages share: an item's buttons for this viewer and its status in words. In
// The admin's look (TF-UI-31): the kit's badge, and the steps a `data-ds` root of their own,
// so they sit in a rebuilt page and in a legacy one (Approvals) alike.
import { HINT, STEP_FORM, SUMMARY_CTA } from '../../../../components/ds';
import { Badge } from '../../../../components/kit';
import type { Staff } from '../../../../lib/server';
import {
  ITEM_STATUS,
  itemMoves,
  retiresRevision,
  type Item,
  type ItemKind,
} from '../../../../lib/customise';
import { itemNeedsPreview } from '../../../../lib/previews';
import { PendingButton } from '../pending-button';
import { PreviewStep } from '../previews/preview-step';
import { activateItem, rejectItem, retireItem, withdrawItem } from './actions';

export function ItemStatusBadge({ item }: { item: Pick<Item, 'status'> }) {
  const { label, tone } = ITEM_STATUS[item.status];
  return <Badge tone={tone}>{label}</Badge>;
}

function Step({
  action,
  id,
  returnTo,
  label,
  subject,
  variant,
  confirm,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  returnTo: string;
  label: string;
  subject: string;
  variant: 'primary' | 'secondary' | 'danger';
  confirm?: string;
}) {
  const hidden = <span className="sr-only"> {subject}</span>;
  const form = (
    <form action={action} className={confirm ? `${STEP_FORM} mt-2 max-w-sm` : undefined}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {confirm && <p className="text-sm text-ink">{confirm}</p>}
      <PendingButton size="sm" variant={variant}>
        {confirm ? `Yes, ${label.toLowerCase()}` : label}
        {hidden}
      </PendingButton>
    </form>
  );
  if (!confirm) return form;
  return (
    <details className="min-w-0">
      <summary className={SUMMARY_CTA}>
        {label}…{hidden}
      </summary>
      {form}
    </details>
  );
}

/** Activate, reject, withdraw or retire, as A2 allows this viewer; why not, for their own draft. */
export function ItemActions({
  item,
  kind,
  staff,
  returnTo,
  now,
}: {
  item: Item;
  kind: ItemKind | undefined;
  staff: Staff;
  returnTo: string;
  now: Date;
}) {
  const moves = itemMoves(item, kind, staff, now);
  const common = { id: item.id, returnTo, subject: `${item.kind} ${item.key} r${item.revision}` };
  // A retire request (R3-11 ADAPT-1): activating it retires the revision it names.
  const retires = retiresRevision(item);
  return (
    <div data-ds className="flex min-w-0 flex-wrap items-start gap-2">
      {item.status === 'draft' && retires === null && (
        // §10.2: any draft may be previewed; A6 asks it of a money, tax, policy or approval change.
        <PreviewStep {...common} needed={moves.activate && itemNeedsPreview(item, kind)} />
      )}
      {moves.activate &&
        (retires === null ? (
          <Step
            {...common}
            action={activateItem}
            label="Activate"
            variant="primary"
            confirm="It comes into force and the revision before is replaced. It cannot be undone; a later change is a new revision."
          />
        ) : (
          <Step
            {...common}
            action={activateItem}
            label="Confirm retiring"
            variant="danger"
            confirm={`Revision ${retires} goes out of force and the shipped default applies. Documents made under it keep it.`}
          />
        ))}
      {moves.reject && (
        <Step
          {...common}
          action={rejectItem}
          label="Reject"
          variant="danger"
          confirm="The draft closes and the revision in force stays. A rejected draft cannot be reopened."
        />
      )}
      {moves.withdraw && (
        <Step {...common} action={withdrawItem} label="Withdraw" variant="secondary" />
      )}
      {moves.retire && (
        <Step
          {...common}
          action={retireItem}
          label="Retire"
          variant="danger"
          confirm="Nothing of this definition stays in force; the shipped default applies. Documents made under it keep it. When it took two people, another admin confirms."
        />
      )}
      {moves.ownDraft && (
        <p className={`${HINT} basis-full`}>You drafted this, so someone else activates it.</p>
      )}
    </div>
  );
}
