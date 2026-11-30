// One seller's proposal (marketplace-operations.md §3, M4): what the seller sent, the details held
// to the category's schema, the listing checks' flags on its photos, the photos themselves, and the
// decision, with accepting or rejecting it on the side while it is open.
// In the admin's look (TF-UI-40): the admin's record page, its cards in a main column and the
// decision in the side one.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { AiDraftNote, Badge, Card, EmptyState } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import {
  categoryOptions,
  categoryPaths,
  PROPOSAL_STATUS,
  proposalBisText,
  proposalPhotoLimit,
  sellerPhotos,
} from '../../../../../lib/catalogue';
import { FLAG_CHECK, findingText, proposalDetails } from '../../../../../lib/listings';
import { moment } from '../../../../../lib/orders';
import { can, coreApi, publicSettings, requireStaff } from '../../../../../lib/server';
import { categoriesOf, sellerNames } from '../../data';
import { AcceptForm, RejectForm } from './forms';

export const metadata: Metadata = { title: 'Seller’s proposal' };

const PROPOSAL_ID = /^cpr_[0-9A-HJKMNP-TV-Z]{26}$/;

const BACK = { href: '/catalogue/proposals', label: 'Sellers’ proposals' };

export default async function ProposalPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const { id } = await params;
  if (!PROPOSAL_ID.test(id)) notFound();
  const query = await searchParams;
  const [res, categories, sellers, settings, checks] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/proposals/{id}', { params: { path: { id } } }),
    categoriesOf(staff),
    sellerNames(staff),
    publicSettings(),
    // The listing checks' open flags on its photos (listing-extraction.md §6).
    coreApi(staff.token)
      .GET('/admin/listings/flags', { params: { query: { subjectId: id } } })
      .catch(() => null),
  ]);
  if (res.response.status === 404) {
    return (
      <Page>
        <OpsHead back={BACK} title="Seller’s proposal" />
        <Card>
          <EmptyState title="No such proposal" body={`No proposal has the id ${id}.`} />
        </Card>
      </Page>
    );
  }
  if (!res.data) throw new Error(`catalogue proposal: HTTP ${res.response.status}`);
  const proposal = res.data;
  const status = PROPOSAL_STATUS[proposal.status];
  const paths = categoryPaths(categories);
  const seller = sellers?.get(proposal.sellerOrgId);
  const decide = proposal.status === 'open' && can(staff, 'catalogue:manage');
  const photos = sellerPhotos(proposal.photoIds);
  // Media serves a seller's photos to catalogue managers only (operations-gaps.md §2).
  const seesPhotos = can(staff, 'catalogue:manage');
  const flags = checks?.data?.flags ?? [];
  const labels = new Map(
    categories.flatMap((c) => c.attributes.map((a) => [a.key, a.label] as const)),
  );
  const details = proposalDetails(proposal, labels);
  return (
    <Page>
      <OpsHead
        back={BACK}
        title={proposal.title}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {proposal.brand} · {proposal.model} · <code className={CODE}>{proposal.id}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="What the seller sent">
            <Facts
              rows={[
                [
                  'Seller',
                  <>
                    {seller ? (
                      <Link href={`/queues/network/${proposal.sellerOrgId}`} className={ROW_LINK}>
                        {seller}
                      </Link>
                    ) : null}{' '}
                    <code className={CODE}>{proposal.sellerOrgId}</code>
                  </>,
                ],
                ['Brand', proposal.brand],
                ['Model', proposal.model],
                [
                  'Category (seller’s guess)',
                  proposal.categoryId
                    ? (paths.get(proposal.categoryId) ?? proposal.categoryId)
                    : null,
                ],
                ['HSN', proposal.hsn],
                ['GTIN', proposal.gtin],
                // FG-04: the BIS licence a category under a Quality Control Order asks for.
                ['BIS licence or registration', proposalBisText(proposal)],
                ['Seller’s note', proposal.note],
                ['Photos', photos.length > 0 ? `${photos.length} sent` : 'None sent'],
                ['Proposed', moment(proposal.createdAt)],
              ]}
            />
          </Card>
          {details.length > 0 && (
            <Card
              title="Details the seller sent"
              description="Held to the category’s schema when the seller proposed. The product-level ones start the draft product if you accept."
            >
              {proposal.ai ? (
                <AiDraftNote>
                  The seller began from an AI suggestion ({proposal.ai.model}, prompt{' '}
                  {proposal.ai.promptVersion}); those marked were kept as drafted.
                </AiDraftNote>
              ) : null}
              <Facts
                rows={details.map((d): [string, ReactNode] => [
                  d.label,
                  <>
                    {d.value}
                    {d.ai ? (
                      <>
                        {' '}
                        <Badge tone="info">Drafted by AI</Badge>
                      </>
                    ) : null}
                  </>,
                ])}
              />
            </Card>
          )}
          {flags.length > 0 && (
            <Card
              title="Listing checks"
              description="What the automatic checks found in the seller’s photos. Ask for better ones in your decision note, or dismiss a flag in the listing checks."
            >
              <ul className="flex flex-col divide-y divide-border text-sm text-ink">
                {flags.map((flag) => (
                  <li key={flag.id} className="py-2 first:pt-0 last:pb-0">
                    <Badge tone={FLAG_CHECK[flag.check].tone}>{FLAG_CHECK[flag.check].label}</Badge>{' '}
                    {findingText(flag)}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {seesPhotos && photos.length > 0 && (
            <Card
              title="The seller’s photos"
              description="Private to the seller and to catalogue staff. Open one to see it whole; one still processing does not open yet."
            >
              <ul className="flex flex-wrap gap-2">
                {photos.map((photo) => (
                  <li key={photo.id}>
                    <a
                      href={photo.src}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
                    >
                      <img
                        src={photo.src}
                        alt={photo.alt}
                        width={96}
                        height={96}
                        loading="lazy"
                        className="size-24 rounded-sm border border-border object-cover"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {proposal.status !== 'open' && (
            <Card title="Decision">
              <Facts
                rows={[
                  ['Outcome', status.label],
                  ['When', proposal.decidedAt ? moment(proposal.decidedAt) : null],
                  ['Note', proposal.decisionNote],
                  [
                    'Draft product',
                    proposal.productId ? (
                      <Link href={`/catalogue/products/${proposal.productId}`} className={ROW_LINK}>
                        <code className={CODE}>{proposal.productId}</code>
                      </Link>
                    ) : null,
                  ],
                ]}
              />
            </Card>
          )}
        </div>
        <aside className={RECORD_COLUMN} aria-label="Decision">
          {decide ? (
            <>
              <AcceptForm
                proposal={proposal}
                leaves={categoryOptions(categories, { leavesOnly: true })}
                maxPhotos={proposalPhotoLimit(settings)}
              />
              <RejectForm proposalId={proposal.id} />
            </>
          ) : (
            <Card title="Decide">
              <p className={HINT}>
                {proposal.status === 'open'
                  ? 'Your role can see this proposal but not decide it.'
                  : 'Decided: nothing more to do here.'}
              </p>
            </Card>
          )}
        </aside>
      </div>
    </Page>
  );
}
