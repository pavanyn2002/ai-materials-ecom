'use client';
// A collection's products in their order (catalogue.md §3): add one by its id or an exact SKU, move
// it up or down, or remove it. The list posts with the editor's form as `product` fields, in
// order; the server resolves SKUs to products when it saves.
// In the admin's look (TF-UI-40): the products in a hairline list, each with its small moves.
import { useState, type KeyboardEvent } from 'react';
import { CODE, FIELDSET, HINT, LEGEND } from '../../../../components/ds';
import { Badge, Button, Input } from '../../../../components/kit';
import {
  addProduct,
  moveProduct,
  removeProduct,
  type OrderItem,
} from '../../../../lib/collections';
import { errorText } from '../../../../lib/messages';

/** The products, one row each under a hairline, in a bordered box. */
// i18n-ignore: class names
const LIST =
  'rounded-control border-border divide-border flex min-w-0 flex-col divide-y border bg-surface';

/** One product: its name and state, its moves beside it from a tablet up. */
// i18n-ignore: class names
const ITEM =
  'flex min-w-0 flex-col gap-2 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between';

/** An item typed here: known by what was typed until it is saved. */
const typed = (value: string): OrderItem => ({
  value,
  title: value,
  state: { label: 'Checked when you save', tone: 'info' },
});

export function ProductOrder({ initial }: { initial: OrderItem[] }) {
  const [items, setItems] = useState(initial);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const values = items.map((item) => item.value);
  const reorder = (next: string[]) =>
    setItems(next.map((value) => items.find((item) => item.value === value) ?? typed(value)));

  const add = () => {
    const edit = addProduct(values, draft);
    if (!edit.ok) {
      setError(errorText(edit.error) ?? null);
      return;
    }
    const value = edit.list.at(-1)!;
    setItems([...items, typed(value)]);
    setDraft('');
    setError(null);
    setSaid(`Added ${value} at position ${edit.list.length}.`);
  };
  const move = (index: number, delta: -1 | 1) => {
    reorder(moveProduct(values, index, delta));
    setSaid(`Moved ${items[index]?.title ?? ''} to position ${index + 1 + delta}.`);
  };
  const remove = (index: number) => {
    reorder(removeProduct(values, index));
    setSaid(`Removed ${items[index]?.title ?? ''}.`);
  };
  // Enter adds the product rather than sending the whole form.
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    add();
  };

  return (
    <fieldset className={FIELDSET}>
      <legend className={LEGEND}>Products, in the order the storefront shows them</legend>
      {items.length === 0 ? (
        <p className={HINT}>No products yet. A collection is published with at least one.</p>
      ) : (
        <ol className={LIST}>
          {items.map((item, index) => (
            <li key={item.value} className={ITEM}>
              <input type="hidden" name="product" value={item.value} />
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <strong className="font-semibold text-ink">{item.title}</strong>
                {item.title !== item.value && <code className={CODE}>{item.value}</code>}
                {item.state && <Badge tone={item.state.tone}>{item.state.label}</Badge>}
              </span>
              <span className="flex shrink-0 flex-wrap gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={index === 0}
                  aria-label={`Move ${item.title} up`}
                  onClick={() => move(index, -1)}
                >
                  Up
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={index === items.length - 1}
                  aria-label={`Move ${item.title} down`}
                  onClick={() => move(index, 1)}
                >
                  Down
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${item.title}`}
                  onClick={() => remove(index)}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
        <Input
          label="Add by product id or exact SKU"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKey}
          autoComplete="off"
          maxLength={40}
          error={error ?? undefined}
          fieldClassName="sm:w-80"
        />
        {/* Level with the field, under its label, from a tablet up. */}
        <Button variant="secondary" onClick={add} className="sm:mt-6.5">
          Add product
        </Button>
      </div>
      <p className="sr-only" role="status">
        {said}
      </p>
    </fieldset>
  );
}
