// Your brands (supply-chain.md §4): a manufacturer's claim to its brand, verified by Ops; the lines
// only its authorised channel buys; and the distributors and dealers it authorises by GSTIN, per
// state, dealers with a tier. Members read; owners change. In the app's look (TF-UI-40): one panel
// per brand with its authorisations in a table, then the form that claims one.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Badge,
  Bullets,
  CELL_FORM,
  CELL_MAIN,
  CELL_SUB,
  Done,
  EmptyState,
  FIELD,
  FIELD_ROW,
  FORM,
  HUB_CONTROL,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  SUB_TITLE,
  SUMMARY_CTA,
  Surface,
  TABLE,
  TEXT_LINK,
  TONE_BADGE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { brandAuthorisations, brands, CoreApiUnavailable, network } from '../../../lib/api';
import { day } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import {
  BRAND_STATUS,
  ROLE,
  stateName,
  tierName,
  type AuthorisationView,
  type BrandView,
} from '../../../lib/supply';
import { authorisePartner, claimBrand, revokeAuthorisation, setRestrictedLines } from './actions';

export const metadata: Metadata = { title: 'Your brands' };

type Search = Promise<Record<string, string | undefined>>;

/** An owner's revoking of one active authorisation, with the reason kept on the record. */
function Revoke({ brand, a }: { brand: BrandView; a: AuthorisationView }) {
  return (
    <details>
      <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>
        Revoke {a.partner.legalName}
      </summary>
      <form action={revokeAuthorisation} className={CELL_FORM}>
        <input type="hidden" name="brandId" value={brand.id} />
        <input type="hidden" name="authorisationId" value={a.id} />
        <label className={FIELD}>
          <span>Why (kept with the record)</span>
          <input name="note" required minLength={3} maxLength={1000} className={HUB_CONTROL} />
        </label>
        <button type="submit" className={cn(hubCta('danger', 'sm'), 'self-start')}>
          Revoke the authorisation
        </button>
      </form>
    </details>
  );
}

function Authorisations({
  brand,
  rows,
  owner,
}: {
  brand: BrandView;
  rows: AuthorisationView[];
  owner: boolean;
}) {
  if (rows.length === 0) {
    return <Muted>No distributor or dealer authorised yet.</Muted>;
  }
  return (
    <TableBox label={`${brand.name}’s authorisations`}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{brand.name}’s authorisations</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Business
            </th>
            <th scope="col" className={TABLE.th}>
              Role
            </th>
            <th scope="col" className={TABLE.th}>
              States
            </th>
            <th scope="col" className={TABLE.th}>
              Standing
            </th>
            {owner ? (
              <th scope="col" className={TABLE.th}>
                Change
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className={cn(TABLE.td, 'min-w-48')}>
                <span className={CELL_MAIN}>{a.partner.legalName}</span>
                <span className={cn(CELL_SUB, 'font-mono')}>GSTIN {a.partner.gstin ?? 'none'}</span>
              </td>
              <td className={TABLE.td}>
                <span className={CELL_MAIN}>{ROLE[a.role]}</span>
                {a.tier ? <span className={CELL_SUB}>{tierName(a.tier)} tier</span> : null}
              </td>
              <td className={TABLE.td}>{a.stateCodes.map(stateName).join(', ')}</td>
              <td className={TABLE.td}>
                <Badge tone={a.status === 'active' ? 'success' : 'danger'}>
                  {a.status === 'active' ? `Since ${day(a.createdAt)}` : 'Revoked'}
                </Badge>
              </td>
              {owner ? (
                <td className={TABLE.td}>
                  {a.status === 'active' ? (
                    <Revoke brand={brand} a={a} />
                  ) : (
                    <span className={CELL_SUB}>{a.revokeNote}</span>
                  )}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** An owner's form that authorises a distributor or a dealer of the brand. */
function AuthoriseForm({ brand }: { brand: BrandView }) {
  return (
    <form action={authorisePartner} className={FORM}>
      <input type="hidden" name="brandId" value={brand.id} />
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Their GSTIN</span>
          <input
            name="gstin"
            required
            maxLength={15}
            autoCapitalize="characters"
            className={HUB_CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>As</span>
          <select name="role" required defaultValue="dealer" className={HUB_CONTROL}>
            <option value="distributor">Distributor: sells your goods to dealers</option>
            <option value="dealer">Dealer: buys from your distributors</option>
          </select>
        </label>
      </div>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>States (letters or GST codes)</span>
          <input name="states" required placeholder="KA, TN" className={HUB_CONTROL} />
        </label>
        <label className={FIELD}>
          <span>Dealer tier (dealers only)</span>
          <input name="tier" placeholder="gold" maxLength={32} className={HUB_CONTROL} />
        </label>
      </div>
      <div>
        <button type="submit" className={hubCta('brand', 'sm')}>
          Authorise
        </button>
      </div>
    </form>
  );
}

function VerifiedBrand({
  brand,
  rows,
  owner,
}: {
  brand: BrandView;
  rows: AuthorisationView[];
  owner: boolean;
}) {
  const lines = brand.restrictedLines.map((l) => l.slug).join('\n');
  return (
    <>
      <h3 className={SUB_TITLE}>Restricted lines</h3>
      <Muted>
        Products only your authorised dealers buy, from your authorised distributors, in their
        states. Everyone else sees them but cannot order them.
      </Muted>
      {brand.restrictedLines.length > 0 ? (
        <Bullets items={brand.restrictedLines.map((l) => l.title)} />
      ) : null}
      {owner ? (
        <form action={setRestrictedLines} className={FORM}>
          <input type="hidden" name="brandId" value={brand.id} />
          <label className={FIELD}>
            <span>Product pages, one per line</span>
            <textarea name="lines" rows={4} defaultValue={lines} className={HUB_CONTROL} />
          </label>
          <div>
            <button type="submit" className={hubCta('outline', 'sm')}>
              Save restricted lines
            </button>
          </div>
        </form>
      ) : null}
      <h3 className={SUB_TITLE}>Distributors and dealers</h3>
      <Authorisations brand={brand} rows={rows} owner={owner} />
      {owner ? <AuthoriseForm brand={brand} /> : null}
    </>
  );
}

function Brand({
  brand,
  rows,
  owner,
}: {
  brand: BrandView;
  rows: AuthorisationView[];
  owner: boolean;
}) {
  const status = BRAND_STATUS[brand.status];
  return (
    <section
      data-ds
      id={brand.id}
      aria-labelledby={`${brand.id}-name`}
      className="flex min-w-0 flex-col gap-4 rounded-container border border-border bg-surface p-5 sm:p-6"
    >
      <h2
        id={`${brand.id}-name`}
        className="flex flex-wrap items-center gap-2 font-heading text-lg leading-snug font-semibold text-ink sm:text-xl"
      >
        {brand.name} <Badge tone={TONE_BADGE[status.tone]}>{status.label}</Badge>
      </h2>
      <Muted>Trade mark {brand.trademarkNumber}</Muted>
      {brand.statusNote ? <p className="text-sm text-ink">Ops: {brand.statusNote}</p> : null}
      {brand.status === 'verified' ? (
        <VerifiedBrand brand={brand} rows={rows} owner={owner} />
      ) : null}
    </section>
  );
}

function ClaimBrand() {
  return (
    <Panel id="claim" title="Claim a brand">
      <form action={claimBrand} className={FORM}>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Brand, as your products name it</span>
            <input name="name" required minLength={2} maxLength={80} className={HUB_CONTROL} />
          </label>
          <label className={FIELD}>
            <span>Trade mark registration number</span>
            <input
              name="trademarkNumber"
              required
              inputMode="numeric"
              maxLength={10}
              className={HUB_CONTROL}
            />
          </label>
        </div>
        <div>
          <button type="submit" className={hubCta('brand')}>
            Claim the brand
          </button>
        </div>
      </form>
    </Panel>
  );
}

export default async function BrandsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/brands');
  const owner = seller.isOwner;
  const [view, mine] = await Promise.all([
    network(seller).catch(() => null),
    brands(seller).catch((error: unknown) => {
      if (error instanceof CoreApiUnavailable) return null;
      throw error;
    }),
  ]);
  const verified = (mine ?? []).filter((b) => b.status === 'verified');
  const rows = new Map(
    await Promise.all(
      verified.map(
        async (b) => [b.id, await brandAuthorisations(seller, b.id).catch(() => [])] as const,
      ),
    ),
  );

  return (
    <Page>
      <HubHead
        title="Your brands"
        lede="If you make the goods, claim your brand. Once Ops verify it, you choose who distributes it and who deals in it, state by state, and which lines only they may buy."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Muted>
        Selling a brand that is not on the platform?{' '}
        <Link href="/brands/letters" className={TEXT_LINK}>
          Upload the brand’s letter
        </Link>{' '}
        and Ops check it.
      </Muted>
      {mine === null ? (
        <NotDone text="Your brands are unavailable for a moment; refresh to try again." />
      ) : view?.party.status !== 'verified' ? (
        <Surface>
          <p className="text-sm leading-relaxed text-ink">
            Brands are claimed by verified sellers. Finish your{' '}
            <Link href="/onboarding" className={TEXT_LINK}>
              onboarding
            </Link>{' '}
            first.
          </p>
        </Surface>
      ) : (
        <>
          {mine.length === 0 ? (
            <EmptyState title="No brand claimed">
              Most sellers have none: this is for manufacturers.
            </EmptyState>
          ) : (
            mine.map((brand) => (
              <Brand key={brand.id} brand={brand} rows={rows.get(brand.id) ?? []} owner={owner} />
            ))
          )}
          {owner ? <ClaimBrand /> : null}
        </>
      )}
    </Page>
  );
}
