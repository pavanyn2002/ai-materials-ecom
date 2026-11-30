// A client board (docs/design/client-boards.md §1, §7): what a designer chose for their client,
// with only the prices the designer lets them see (C2). Signed out, the client is asked to sign in
// with the phone or email it was sent to and comes back here; signed in with that contact, they
// approve or reject each thing (C4); with another, they are told so without being told which.
// Never indexed, and the link's token never leaves in a Referer. A stale link shows "not available".
// In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Muted, Notice, Panel } from '../../../components/account/ds';
import { cta } from '../../../components/ds/styles';
import { ClientBoardItems } from '../../../components/storefront/client-board';
import { ShopFrame } from '../../../components/storefront/shop-frame';
import { accountClientBoardLink } from '../../../i18n/messages/account-client-board-link';
import { getLocale, getT } from '../../../i18n/server';
import { day } from '../../../lib/account/format';
import { signInPath } from '../../../lib/account/paths';
import { siteUrl } from '../../../lib/content';
import { param, type Search } from '../../../lib/site';
import {
  CLIENT_BOARD_TOKEN,
  clientBoardPath,
  decidedNotice,
} from '../../../lib/storefront/client-boards';
import { openClientBoard, sessionCookie } from '../../../lib/storefront/data';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountClientBoardLink);
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
    referrer: 'same-origin',
  };
}

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Search> };

export default async function ClientBoardPage({ params, searchParams }: Props) {
  const [{ token }, query, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(accountClientBoardLink),
  ]);
  if (!CLIENT_BOARD_TOKEN.test(token)) notFound();
  const seen = await openClientBoard(token, await sessionCookie());
  if (seen === 'gone') notFound();
  if (seen === null) throw new Error('client board unavailable');
  const { board, verified, decisions, signedIn } = seen;
  const decided = param(query, 'decided');
  const notice = decidedNotice(decided, locale);
  const signIn = signInPath(clientBoardPath(token));
  const priced = board.items.some((i) => i.priceKind !== null);

  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[]}>
      <AccountPage>
        <AccountHead
          eyebrow={t('eyebrow')}
          title={board.name}
          lede={priced ? t('ledePriced') : t('lede')}
        />
        {notice ? (
          <Notice tone={decided === 'saved' ? 'success' : 'danger'}>{notice}</Notice>
        ) : null}
        {!signedIn ? (
          <Panel id="client-sign-in" tone="raised" title={t('gateTitle')} lede={t('gateBody')}>
            <Link href={signIn} className={`${cta('brand', 'md')} self-start`}>
              {t('gateButton')}
            </Link>
          </Panel>
        ) : !verified ? (
          <Panel id="client-other" tone="raised" title={t('otherTitle')} lede={t('otherBody')}>
            <Link href={signIn} className={`${cta('outline', 'md')} self-start`}>
              {t('signInAgain')}
            </Link>
          </Panel>
        ) : null}
        <ClientBoardItems
          token={token}
          name={board.name}
          items={board.items}
          decisions={decisions}
          canDecide={verified}
        />
        <Muted>{t('expiry', { date: day(board.expiresAt) })}</Muted>
      </AccountPage>
    </ShopFrame>
  );
}
