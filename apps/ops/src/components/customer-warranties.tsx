// A customer's warranties beside their support ticket (docs/design/warranties.md §4), each a link,
// for staff holding aftersales:read, so Support can see what is covered and until when. In the
// admin's look (TF-UI-30): the kit's Card, a `data-ds` root. FS-05: each opens its own page.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import Link from 'next/link';
import { warrantyHref } from '../lib/warranty';
import { CODE, Muted, ROW_LINK } from './ds';
import { Badge, Card, type Tone } from './kit';

export type StaffWarranty =
  CoreApiPaths['/admin/warranties']['get']['responses'][200]['content']['application/json']['warranties'][number];

const STATUS: Record<StaffWarranty['status'], { label: string; tone: Tone }> = {
  active: { label: 'Covered', tone: 'success' },
  expired: { label: 'Ended', tone: 'neutral' },
  void: { label: 'Void', tone: 'neutral' },
};

const SOURCE: Record<StaffWarranty['sourceKind'], string> = {
  order_line: 'Order',
  project: 'Project',
  quick_job: 'Quick job',
};

/** At most `latest` rows, in force first by the nearest end (core-api's order). */
export function CustomerWarrantiesCard({
  warranties,
  latest = 5,
}: {
  warranties: readonly StaffWarranty[] | null;
  latest?: number;
}) {
  const description =
    'Registered from deliveries, handovers and quick jobs. Open one to see it in full.';
  if (!warranties) {
    return (
      <Card title="Warranties" description={description}>
        <Muted>Warranties did not load. Refresh the page in a moment.</Muted>
      </Card>
    );
  }
  return (
    <Card title="Warranties" description={description}>
      {warranties.length === 0 ? <Muted>None registered.</Muted> : null}
      {warranties.slice(0, latest).map((w) => (
        <div key={w.id} className="text-sm leading-relaxed [overflow-wrap:anywhere] text-ink-muted">
          <Badge tone={STATUS[w.status].tone}>{STATUS[w.status].label}</Badge>{' '}
          {/* FS-05: open it (and void it, for aftersales:manage). */}
          <Link href={warrantyHref(w.id)} className={ROW_LINK}>
            {w.title}
          </Link>{' '}
          · {SOURCE[w.sourceKind]} <code className={CODE}>{w.sourceId}</code> · {w.startsOn} to{' '}
          {w.endsOn}
        </div>
      ))}
      {warranties.length > latest ? <Muted>and {warranties.length - latest} more.</Muted> : null}
    </Card>
  );
}
