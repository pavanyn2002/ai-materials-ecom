// An order's test certificates on Ops' order pages (material-proof.md §4, §8; FG-11): each
// certificate the seller attached, its file (through Media's short-lived link), the lines it names,
// its standing and every check, newest first. Read-only with `commerce:read`; nothing shows when the
// order has none. The words are the seller's and the checker's: the platform verifies nothing.
import { HINT, cn } from './ds';
import { Badge, Card } from './kit';
import { checkLine, KIND, linesText, STANDING, type OrderCertificates } from '../lib/certificates';
import { moment } from '../lib/orders';
import { can, coreApi, type Staff } from '../lib/server';

/** A file link from Media, only when it is https (never a script or data URL). */
const safeUrl = (url: string | null): string | null =>
  url && /^https:\/\//.test(url) ? url : null;

export function CertificateList({ view }: { view: OrderCertificates }) {
  return (
    <ul className="flex flex-col gap-4">
      {view.certificates.map((c) => {
        const standing = STANDING[c.standing];
        const url = safeUrl(c.file?.url ?? null);
        return (
          <li key={c.id} data-slot="order-certificate" className="flex flex-col gap-1 text-sm">
            <p className="font-semibold text-ink">
              {KIND[c.kind]} {c.number} <Badge tone={standing.tone}>{standing.text}</Badge>
            </p>
            <p className={HINT}>
              {c.issuer} · batch {c.batch} · {linesText(c.lineNos)} · attached by the seller{' '}
              {moment(c.attachedAt)}
            </p>
            {url ? (
              <a href={url} rel="noopener noreferrer" target="_blank" className="underline">
                Open the seller’s file
              </a>
            ) : (
              <p className={HINT}>The file is not available just now.</p>
            )}
            {c.withdrawn ? (
              <p className={HINT}>
                Withdrawn {moment(c.withdrawn.at)}: {c.withdrawn.reason}
              </p>
            ) : null}
            {c.checks.map((check) => (
              <p key={check.id} className={cn(HINT, 'ps-3')}>
                {check.outcome === 'mismatch' ? 'Mismatch. ' : 'Matches. '}
                {checkLine(check)} {moment(check.checkedAt)}
              </p>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

export async function CertificatesCard({ staff, orderId }: { staff: Staff; orderId: string }) {
  if (!can(staff, 'commerce:read')) return null;
  const read = await coreApi(staff.token)
    .GET('/admin/commerce/orders/{id}/certificates', { params: { path: { id: orderId } } })
    .catch(() => null);
  const view = read?.data;
  if (!view || view.certificates.length === 0) return null;
  return (
    <Card
      id="certificates"
      title="Test certificates"
      description="What the seller attached and what the buyer’s side found. The platform verifies nothing."
    >
      <CertificateList view={view} />
    </Card>
  );
}
