'use client';
// Which of the seller's photos become the draft product's images, and in what order
// (operations-gaps.md §3, O5): all of them in the seller's order unless Ops untick or move one. The
// ticked ones post with the accept form as `imageIds`, in the order shown; without script the
// seller's order is sent as it is.
// In the admin's look (TF-UI-40): each photo a row with its tick and its moves.
import { useState } from 'react';
import { CHECK_BOX, FIELDSET, HINT, LEGEND } from '../../../../../components/ds';
import { Button } from '../../../../../components/kit';
import { moveProduct } from '../../../../../lib/collections';

export interface PickPhoto {
  id: string;
  src: string;
  alt: string;
}

/** `max`: the photos a proposal carries at most, `catalogue.proposals.max_photos` in force. */
export function PhotoPicker({ photos, max }: { photos: PickPhoto[]; max: number }) {
  const [order, setOrder] = useState(photos.map((p) => p.id));
  const [said, setSaid] = useState('');
  const byId = new Map(photos.map((p) => [p.id, p]));
  const move = (index: number, delta: -1 | 1) => {
    setOrder(moveProduct(order, index, delta));
    const name = byId.get(order[index] ?? '')?.alt ?? 'the photo';
    setSaid(`Moved ${name} to position ${index + 1 + delta}.`);
  };
  return (
    <fieldset className={FIELDSET}>
      <legend className={LEGEND}>The product’s images</legend>
      <p className={HINT}>
        Ticked photos become new public catalogue images, the first as the main one; the seller’s
        own uploads stay private. At most {max}.
      </p>
      <input type="hidden" name="photosOffered" value="1" />
      <ol className="flex flex-col gap-2">
        {order.map((id, index) => {
          const photo = byId.get(id);
          if (!photo) return null;
          return (
            <li key={id} className="grid grid-cols-[auto_4rem_1fr] items-center gap-2">
              <input
                type="checkbox"
                id={`image-${id}`}
                name="imageIds"
                value={id}
                defaultChecked
                className={CHECK_BOX}
              />
              <label htmlFor={`image-${id}`}>
                <img
                  src={photo.src}
                  alt={photo.alt}
                  width={64}
                  height={64}
                  loading="lazy"
                  className="size-16 rounded-sm border border-border object-cover"
                />
              </label>
              <span className="flex flex-wrap gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={index === 0}
                  aria-label={`Move ${photo.alt} up`}
                  onClick={() => move(index, -1)}
                >
                  Up
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={index === order.length - 1}
                  aria-label={`Move ${photo.alt} down`}
                  onClick={() => move(index, 1)}
                >
                  Down
                </Button>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" role="status">
        {said}
      </p>
    </fieldset>
  );
}
