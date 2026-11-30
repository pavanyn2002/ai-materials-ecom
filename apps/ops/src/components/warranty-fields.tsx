// Warranty terms' two fields on a product or a service (docs/design/warranties.md §2): the months
// and the terms in words, both or neither. A server component inside the caller's form, in
// The admin's look (TF-UI-31): the kit's fields.
import { FIELD, OPS_CONTROL, cn } from './ds';
import { Input } from './kit';
import {
  MAX_WARRANTY_MONTHS,
  MAX_WARRANTY_TERMS,
  MIN_WARRANTY_MONTHS,
} from '../lib/warranty-terms';

export function WarrantyFields({
  id,
  months,
  terms,
}: {
  id: string;
  months: number | null | undefined;
  terms: string | null | undefined;
}) {
  return (
    <>
      <Input
        label="Warranty (months)"
        name="warrantyMonths"
        type="number"
        min={MIN_WARRANTY_MONTHS}
        max={MAX_WARRANTY_MONTHS}
        defaultValue={months ?? ''}
        hint="Leave both warranty fields blank for none. A change applies to later deliveries only."
      />
      <div data-ds className="flex min-w-0 flex-col gap-1.5">
        <label className={FIELD} htmlFor={id}>
          Warranty terms (what is covered and how to claim)
        </label>
        <textarea
          id={id}
          name="warrantyTerms"
          className={cn(OPS_CONTROL, 'min-h-20 py-2')}
          maxLength={MAX_WARRANTY_TERMS}
          rows={4}
          defaultValue={terms ?? ''}
        />
      </div>
    </>
  );
}
