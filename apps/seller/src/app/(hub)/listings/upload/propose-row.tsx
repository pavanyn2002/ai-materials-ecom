'use client';
// Proposing a product from the upload report (marketplace-operations.md §4, seller-hub.md Q6): a
// row that matched no product, with the brand, model and barcode it gave filled in. The answer
// shows in place, so the rest of the report stays on screen. In the app's look (TF-UI-40): a
// small button that opens the form in the row's cell, and @brand/site-ui's Alert for the answer.
import Link from 'next/link';
import { useActionState } from 'react';
import { Alert, CELL_FORM, SUMMARY_CTA, TEXT_LINK, cn, hubCta } from '../../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../../components/icons';
import { ProposalFields, type CategoryChoice } from '../../../../components/proposal-fields';
import { errorText } from '../../../../lib/messages';
import { NOT_PROPOSED, type ProposalDraft } from '../../../../lib/proposals';
import { proposeFromUpload } from '../proposals/actions';

export function ProposeRow({
  orgId,
  draft,
  categories,
}: {
  orgId: string;
  draft: ProposalDraft;
  categories: readonly CategoryChoice[];
}) {
  const [state, action, pending] = useActionState(proposeFromUpload, NOT_PROPOSED);
  if (state.sent) {
    return (
      <Alert tone="success" icon={<CheckIcon />} className="mt-3 w-72">
        <strong>Proposed.</strong> We are looking at it; follow it on{' '}
        <Link href="/listings/proposals" className={TEXT_LINK}>
          Product proposals
        </Link>
        .
      </Alert>
    );
  }
  return (
    <details className="mt-3">
      <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>Propose this product</summary>
      <form action={action} className={cn(CELL_FORM, 'w-[32rem]')}>
        <input type="hidden" name="orgId" value={orgId} />
        <ProposalFields categories={categories} draft={draft} />
        {state.error ? (
          <Alert tone="danger" icon={<AlertIcon />}>
            <strong>Not proposed.</strong> {errorText(state.error)}
          </Alert>
        ) : null}
        <div>
          <button
            type="submit"
            className={hubCta('brand', 'sm')}
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? 'Proposing…' : 'Propose it for the catalogue'}
          </button>
        </div>
      </form>
    </details>
  );
}
