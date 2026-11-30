// A service request's deadlines (warranties.md W4, Q6) with the missed one marked: a glyph and a
// word beside the time, so it reads without colour. Used by the aftersales queue and its detail.
// In the admin's look (TF-UI-40): the kit's SLA badge.
import type { Deadline } from '../lib/aftersales';
import { moment } from '../lib/orders';
import { HINT } from './ds';
import { SlaBadge } from './kit';

export function RequestDeadlines({ deadlines }: { deadlines: readonly Deadline[] }) {
  if (deadlines.length === 0) return <span className={HINT}>None (paid service)</span>;
  return (
    <>
      {deadlines.map((d) => (
        <p
          key={d.which}
          className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink"
        >
          {d.label} {moment(d.at)}
          {d.over && <SlaBadge state="breached" due={d.over} />}
        </p>
      ))}
    </>
  );
}
