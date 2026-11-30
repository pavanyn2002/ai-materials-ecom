// The decision on an open proposal (marketplace-operations.md §3, M4): accept it into a draft
// product, prefilled from what the seller sent and starting with the seller's photos Ops choose
// (operations-gaps.md §3), or reject it with a note the seller reads.
// In the admin's look (TF-UI-40): kit cards carrying the anchors, kit fields.
import {
  Button,
  Card,
  Input,
  Select,
  TextArea,
  type SelectOption,
} from '../../../../../components/kit';
import { sellerPhotos, suggestSlug, type Proposal } from '../../../../../lib/catalogue';
import { acceptProposal, rejectProposal } from './actions';
import { PhotoPicker } from './photo-picker';

/** A card a refusal comes back to: clear of the page's top when scrolled to. */
// i18n-ignore: class names
const ANCHOR = 'scroll-mt-6';

/** A card's form: its fields the card's width, one under the other, the button last at its own. */
// i18n-ignore: class names
const CARD_FORM = 'flex min-w-0 flex-col gap-4 [&>button]:self-start';

export function AcceptForm({
  proposal,
  leaves,
  maxPhotos,
}: {
  proposal: Proposal;
  leaves: SelectOption[];
  /** `catalogue.proposals.max_photos` in force. */
  maxPhotos: number;
}) {
  // The seller's guess is offered only when products may live there.
  const guess =
    proposal.categoryId && leaves.some((o) => o.value === proposal.categoryId)
      ? proposal.categoryId
      : '';
  const photos = sellerPhotos(proposal.photoIds);
  return (
    <Card
      id="accept"
      className={ANCHOR}
      title="Accept"
      description="Makes a draft product with the seller’s brand and the photos you choose. Complete it (variants, attributes, more images) through the catalogue import, then publish it."
    >
      <form action={acceptProposal} className={CARD_FORM}>
        <input type="hidden" name="proposalId" value={proposal.id} />
        <Select
          label="Category"
          name="categoryId"
          options={leaves}
          placeholder="Choose where it goes"
          defaultValue={guess}
          hint="Only the lowest categories hold products"
          required
        />
        <Input
          label="Slug"
          name="slug"
          required
          minLength={2}
          maxLength={120}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          defaultValue={suggestSlug(proposal)}
          hint="Lowercase words joined by hyphens"
          autoComplete="off"
        />
        <Input
          label="HSN"
          name="hsn"
          required
          inputMode="numeric"
          pattern="[0-9]{4}|[0-9]{6}|[0-9]{8}"
          defaultValue={proposal.hsn ?? ''}
          hint="4, 6 or 8 digits"
          autoComplete="off"
        />
        <Input
          label="Title (optional)"
          name="title"
          minLength={3}
          maxLength={200}
          placeholder={proposal.title}
          hint="Leave empty to keep the seller’s"
        />
        <Input
          label="Brand (optional)"
          name="brand"
          maxLength={100}
          placeholder={proposal.brand}
          hint="Leave empty to keep the seller’s; a product’s brand is at most 100 characters"
        />
        {photos.length > 0 && <PhotoPicker photos={photos} max={maxPhotos} />}
        <TextArea label="Note for the seller (optional)" name="note" maxLength={500} rows={2} />
        <Button type="submit">Accept and make the draft</Button>
      </form>
    </Card>
  );
}

export function RejectForm({ proposalId }: { proposalId: string }) {
  return (
    <Card
      id="reject"
      className={ANCHOR}
      title="Reject"
      description="The seller sees your note and may propose again."
    >
      <form action={rejectProposal} className={CARD_FORM}>
        <input type="hidden" name="proposalId" value={proposalId} />
        <TextArea
          label="Why (the seller reads this)"
          name="note"
          required
          minLength={3}
          maxLength={500}
          rows={3}
        />
        <Button type="submit" variant="secondary">
          Reject proposal
        </Button>
      </form>
    </Card>
  );
}
