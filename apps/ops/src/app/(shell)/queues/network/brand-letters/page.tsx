// Sellers' brand letters (buyer-extras.md DL8–DL10, §6; FG-13): a seller whose brand is not on
// the platform uploads the brand's letter; Ops read it and verify or reject it, oldest first, and
// may revoke a verified one. While verified and in force, the seller's listings of the brand show
// it as authorised. The letters in a list card, each decision a small form in its row.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, ROW_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, EmptyState, Input, TableScroll } from '../../../../../components/kit';
import { TabLinks } from '../../../../../components/tab-links';
import {
  isLetterStatus,
  LETTER_ROLE,
  LETTER_STATUS,
  LETTER_VIEWS,
  letterDecisions,
  type LetterDecision,
  type LetterStatus,
} from '../../../../../lib/buyer-extras';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { decideLetter } from './actions';

export const metadata: Metadata = { title: 'Brand letters' };

const QUEUE = '/queues/network/brand-letters';
const TABS = LETTER_VIEWS.map((v) => ({
  key: v.key,
  label: v.label,
  href: `${QUEUE}?status=${v.key}`,
}));

/** "15 Oct 2026" from a YYYY-MM-DD day. */
const day = (d: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${d}T00:00:00Z`),
  );

function Decision({
  letterId,
  status,
  decision,
  label,
}: {
  letterId: string;
  status: LetterStatus;
  decision: LetterDecision;
  label: string;
}) {
  return (
    <form action={decideLetter} className="flex min-w-56 flex-col items-start gap-2">
      <input type="hidden" name="letterId" value={letterId} />
      <input type="hidden" name="decision" value={decision} />
      <input type="hidden" name="status" value={status} />
      <Input
        label={`Note the seller sees (${label.toLowerCase()})`}
        name="note"
        required
        minLength={3}
        maxLength={500}
        fieldClassName="w-full"
      />
      <Button type="submit" variant="secondary" size="sm">
        {label}
      </Button>
    </form>
  );
}

export default async function BrandLettersPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'network:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status: LetterStatus = isLetterStatus(raw) ? raw : 'pending';
  const res = await coreApi(staff.token).GET('/admin/network/brand-letters', {
    params: { query: { status } },
  });
  if (!res.data) throw new Error(`brand letters: HTTP ${res.response.status}`);
  const rows = res.data.letters;
  const manage = can(staff, 'network:manage');
  return (
    <Page>
      <OpsHead
        back={{ href: '/queues/network', label: 'Vendors & sellers' }}
        title="Brand letters"
        lede="A seller of a brand that is not on the platform uploads the brand’s letter. Read it: it should be on the maker’s letterhead, name the seller, the role and the states, and be signed. Verified, the seller’s listings show the brand as authorised until the letter runs out."
        counts={
          status === 'pending'
            ? [{ key: 'waiting', value: rows.length, label: 'to check' }]
            : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <TabLinks label="Letters by state" tabs={TABS} current={status} />
      <ListCard>
        {rows.length === 0 ? (
          <EmptyState title="No letters here." />
        ) : (
          <TableScroll label="Brand letters, oldest first">
            <table>
              <caption>Brand letters, oldest first</caption>
              <thead>
                <tr>
                  <th scope="col">Brand</th>
                  <th scope="col">Seller</th>
                  <th scope="col">States</th>
                  <th scope="col">In force</th>
                  <th scope="col">State</th>
                  {manage ? <th scope="col">Decide</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ letter, sellerName }) => {
                  const shown = LETTER_STATUS[letter.status];
                  return (
                    <tr key={letter.id}>
                      <td>
                        {letter.brand} · {LETTER_ROLE[letter.role]}
                        <br />
                        {letter.file?.url ? (
                          <a href={letter.file.url} className={ROW_LINK} rel="noopener noreferrer">
                            Read the letter
                          </a>
                        ) : (
                          'The file is being processed'
                        )}
                      </td>
                      <td>
                        <Link href={`/queues/network/${letter.orgId}`} className={ROW_LINK}>
                          {sellerName}
                        </Link>
                      </td>
                      <td>{letter.stateCodes.join(', ')}</td>
                      <td>
                        {day(letter.issuedOn)} to {day(letter.validUntil)}
                      </td>
                      <td>
                        <Badge tone={shown.tone}>{shown.label}</Badge>
                        {letter.statusNote ? <p>{letter.statusNote}</p> : null}
                      </td>
                      {manage ? (
                        <td>
                          <div className="flex flex-col gap-4">
                            {letterDecisions(letter.status).map((d) => (
                              <Decision
                                key={d.decision}
                                letterId={letter.id}
                                status={status}
                                decision={d.decision}
                                label={d.label}
                              />
                            ))}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
