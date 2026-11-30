// A brand's letters (docs/design/buyer-extras.md DL8–DL10, §6; FG-13): a seller whose brand is
// not on the platform uploads the brand's letter; Ops check it; while it is verified and in force,
// the seller's listings of the brand show it as authorised. Members read; owners upload and
// withdraw. One table of the letters, then the form.
import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandLetterForm } from '../../../../components/brand-letter-form';
import {
  Badge,
  CELL_MAIN,
  CELL_SUB,
  Done,
  EmptyState,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  TABLE,
  TEXT_LINK,
  TONE_BADGE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { isLive, LETTER_STATUS, type LetterView } from '../../../../lib/brand-letters';
import { day } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import { coreApi, requireSeller } from '../../../../lib/session';
import { ROLE, stateName } from '../../../../lib/supply';
import { withdrawLetter } from './actions';

export const metadata: Metadata = { title: 'Brand letters' };

type Search = Promise<Record<string, string | undefined>>;

function Letters({ letters, owner }: { letters: LetterView[]; owner: boolean }) {
  return (
    <TableBox label="Your brand letters">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your brand letters</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Brand
            </th>
            <th scope="col" className={TABLE.th}>
              States
            </th>
            <th scope="col" className={TABLE.th}>
              In force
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
          {letters.map((l) => {
            const status = LETTER_STATUS[l.status];
            return (
              <tr key={l.id}>
                <td className={cn(TABLE.td, 'min-w-40')}>
                  <span className={CELL_MAIN}>{l.brand}</span>
                  <span className={CELL_SUB}>{ROLE[l.role]}</span>
                  {l.file?.url ? (
                    <a href={l.file.url} className={TEXT_LINK} rel="noopener noreferrer">
                      The letter
                    </a>
                  ) : (
                    <span className={CELL_SUB}>The file is being processed</span>
                  )}
                </td>
                <td className={TABLE.td}>{l.stateCodes.map(stateName).join(', ')}</td>
                <td className={TABLE.td}>
                  {day(l.issuedOn)} to {day(l.validUntil)}
                </td>
                <td className={TABLE.td}>
                  <Badge tone={TONE_BADGE[status.tone]}>{status.label}</Badge>
                  {l.statusNote ? <span className={CELL_SUB}>Ops: {l.statusNote}</span> : null}
                </td>
                {owner ? (
                  <td className={TABLE.td}>
                    {isLive(l.status) ? (
                      <form action={withdrawLetter}>
                        <input type="hidden" name="letterId" value={l.id} />
                        <button type="submit" className={hubCta('outline', 'sm')}>
                          Withdraw
                        </button>
                      </form>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function BrandLettersPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/brands/letters');
  const res = await coreApi(seller.token).GET('/v1/orgs/{orgId}/brand-letters', {
    params: { path: { orgId: seller.org.id } },
  });
  const letters = res.data?.letters ?? null;
  return (
    <Page>
      <HubHead
        title="Brand letters"
        lede="Sell a brand that is not on the platform? Upload the brand’s letter authorising you. Once Ops check it, your listings of that brand show you as its authorised distributor or dealer while the letter is in force."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Muted>
        A brand on the platform authorises its own distributors and dealers:{' '}
        <Link href="/brands" className={TEXT_LINK}>
          your brands
        </Link>
        .
      </Muted>
      {letters === null ? (
        <NotDone text="Your letters are unavailable for a moment; refresh to try again." />
      ) : letters.length === 0 ? (
        <EmptyState title="No letter uploaded">
          Most sellers need none: this is for a brand that is not on the platform.
        </EmptyState>
      ) : (
        <Letters letters={letters} owner={seller.isOwner} />
      )}
      {seller.isOwner ? (
        <Panel id="upload" title="Upload a brand’s letter">
          <BrandLetterForm />
        </Panel>
      ) : null}
    </Page>
  );
}
