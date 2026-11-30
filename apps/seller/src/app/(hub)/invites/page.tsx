// Inviting the seller's own buyers (supplier-invites.md §1, §3): its link to share anywhere, the
// phone list for owners (each number its own link, sent from the seller's phone, Q1), the numbers
// invited (last four only, V4) and the invitees: their business and standing once they applied,
// when they joined, and the seller's own orders from them. In the app's look (TF-UI-40): a panel
// each for the link and the phone list, then the numbers and the invitees in white list cards.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  Badge,
  CELL_MAIN,
  CELL_SUB,
  EmptyState,
  HINT,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  TABLE,
  TONE_BADGE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { CoreApiUnavailable, supplierInvites } from '../../../lib/api';
import { runtimeBrand } from '../../../lib/brand';
import { env } from '../../../lib/config';
import { count, day, rupees } from '../../../lib/format';
import {
  inviteLink,
  inviteMessage,
  maskedPhone,
  standing,
  whatsappShareUrl,
  type SupplierInvitesView,
} from '../../../lib/invites';
import { requireSeller } from '../../../lib/session';
import { CopyLink } from './copy-link';
import { PhoneInvites } from './phone-form';

export const metadata: Metadata = { title: 'Invite your buyers' };

/** A list card's title with its count beside it, muted. */
function Counted({ title, n }: { title: string; n: number }) {
  return (
    <>
      {title} <span className="font-normal text-ink-muted">({n})</span>
    </>
  );
}

/** Table head cells, in order. */
function Head({ columns }: { columns: readonly ReactNode[] }) {
  return (
    <thead>
      <tr>
        {columns.map((c, i) => (
          <th key={i} scope="col" className={TABLE.th}>
            {c}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function InvitedNumbers({ phones }: { phones: SupplierInvitesView['phones'] }) {
  if (phones.length === 0) {
    return <p className={cn(HINT, 'px-5 py-4')}>No numbers invited yet.</p>;
  }
  return (
    <TableBox label="Numbers you invited">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Numbers you invited</caption>
        <Head columns={['Number', 'Name', 'Used', 'Invited']} />
        <tbody>
          {phones.map((p) => (
            <tr key={p.id}>
              <td className={cn(TABLE.td, 'font-mono whitespace-nowrap')}>
                {maskedPhone(p.phoneLast4)}
              </td>
              <td className={TABLE.td}>{p.label ?? <span className={HINT}>No name</span>}</td>
              <td className={TABLE.td}>
                <Badge tone={p.used ? 'success' : 'info'}>
                  {p.used ? 'Yes: joined' : 'Not yet'}
                </Badge>
              </td>
              <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(p.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function Invitees({ invitees }: { invitees: SupplierInvitesView['invitees'] }) {
  if (invitees.length === 0) {
    return (
      <div className="p-5">
        <EmptyState level={3} title="No one has joined yet">
          When a buyer signs in through your link and applies for a trade account, they show here.
        </EmptyState>
      </div>
    );
  }
  return (
    <TableBox label="Your invitees">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your invitees</caption>
        <Head columns={['Business', 'Standing', 'Joined', 'Your orders from them']} />
        <tbody>
          {invitees.map((inv) => {
            const s = standing(inv.business);
            return (
              <tr key={inv.id}>
                <td className={cn(TABLE.td, 'min-w-48')}>
                  <span className={CELL_MAIN}>
                    {inv.business?.name ?? <span className={HINT}>Not named yet</span>}
                  </span>
                  <span className={CELL_SUB}>
                    {inv.via === 'phone' ? 'Invited by phone' : 'Through your link'}
                  </span>
                </td>
                <td className={TABLE.td}>
                  <Badge tone={TONE_BADGE[s.tone]}>{s.label}</Badge>
                </td>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(inv.joinedAt)}</td>
                <td className={TABLE.td}>
                  {inv.orders === 0 ? (
                    <span className={HINT}>None yet</span>
                  ) : (
                    <>
                      <span className={CELL_MAIN}>{rupees(inv.goodsPaise)}</span>
                      <span className={CELL_SUB}>
                        {count(inv.orders)} {inv.orders === 1 ? 'order' : 'orders'}
                      </span>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function InvitesPage() {
  const seller = await requireSeller('/invites');
  const [view, brand] = await Promise.all([
    supplierInvites(seller).catch((error: unknown) => {
      if (error instanceof CoreApiUnavailable) return null;
      throw error;
    }),
    runtimeBrand(),
  ]);
  const webUrl = env().WEB_URL;
  const product = brand.names.product;
  const link = view ? inviteLink(webUrl, view.linkCode) : null;
  return (
    <Page>
      <HubHead
        title="Invite your buyers"
        lede={`Contractors and designers who join through your link get a fast-tracked trade account and show up here. ${product} never messages them: you send the invite yourself.`}
      />
      {view === null || link === null ? (
        <NotDone text="Your invites are unavailable for a moment; refresh to try again." />
      ) : (
        <>
          <Panel id="your-link" title="Your link">
            <CopyLink link={link} />
            <p>
              <a
                className={hubCta('brand', 'sm')}
                href={whatsappShareUrl(
                  inviteMessage({ seller: seller.org.name, brand: product, link }),
                )}
                target="_blank"
                rel="noopener noreferrer"
              >
                Share on WhatsApp
              </a>
            </p>
          </Panel>
          <Panel id="by-phone" title="Invite by phone">
            {seller.isOwner ? (
              <PhoneInvites
                orgId={seller.org.id}
                webUrl={webUrl}
                seller={seller.org.name}
                brand={product}
              />
            ) : (
              <Muted>
                Only the business’s owners invite by phone. Share your link above instead.
              </Muted>
            )}
          </Panel>
          <ListCard
            id="invited-numbers"
            title={<Counted title="Invited numbers" n={view.phones.length} />}
          >
            <InvitedNumbers phones={view.phones} />
          </ListCard>
          <ListCard
            id="invitees"
            title={<Counted title="Your invitees" n={view.invitees.length} />}
          >
            <Invitees invitees={view.invitees} />
          </ListCard>
        </>
      )}
    </Page>
  );
}
