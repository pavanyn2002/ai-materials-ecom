// Test certificates on an order (docs/design/material-proof.md P1–P4; TP-06): each certificate
// the seller attached with its file and how the buyer checked it, the lines that need one before
// they leave, and for an owner the form to attach one and a withdraw button while unchecked. The
// buyer's checks show what was seen, never who checked.
import { randomUUID } from 'node:crypto';
import { withdrawCertificate } from '../app/(hub)/certificate-actions';
import { day } from '../lib/format';
import {
  KIND_TEXT,
  mayWithdraw,
  standingText,
  uncovered,
  type SellerCertificates,
} from '../lib/material-proof';
import { CertificateForm } from './certificate-form';
import { FIELD, HUB_CONTROL, Muted, Panel, STEP_FORM, SUB_TITLE, TEXT_LINK, hubCta } from './ds';

export function CertificatesPanel({
  view,
  isOwner,
  project = false,
}: {
  view: SellerCertificates;
  isOwner: boolean;
  project?: boolean;
}) {
  const missing = uncovered(view);
  const lineText = (lineNos: readonly number[]) =>
    lineNos
      .map((n) => view.lines.find((l) => l.lineNo === n)?.description ?? `line ${n}`)
      .join(', ');
  return (
    <Panel id="certificates" title="Test certificates">
      <Muted>
        Attach the maker’s test certificate for the goods you send: the mill test certificate for
        steel, the batch and week for cement. The buyer checks the batch on the goods against it.
      </Muted>
      {missing.length > 0 ? (
        <p className="text-sm font-medium text-danger-fg">
          Needed before the goods leave: {missing.map((l) => l.description).join(', ')}.
        </p>
      ) : null}
      {view.certificates.length === 0 ? <Muted>No certificate attached yet.</Muted> : null}
      {view.certificates.map((c) => (
        <div key={c.id} className="flex flex-col gap-1" data-standing={c.standing}>
          <h3 className={SUB_TITLE}>
            {KIND_TEXT[c.kind]} {c.number}, batch {c.batch}
          </h3>
          <p className="text-sm">
            {c.issuer}
            {c.issuedOn ? `, issued ${day(c.issuedOn)}` : ''}. For {lineText(c.lineNos)}.{' '}
            {c.file?.url ? (
              <a href={c.file.url} className={TEXT_LINK} target="_blank" rel="noreferrer">
                Open the file
              </a>
            ) : null}
          </p>
          <p className="text-sm text-ink-muted">{standingText(c)}</p>
          {isOwner && view.enabled && mayWithdraw(c) ? (
            <form action={withdrawCertificate} className={STEP_FORM}>
              <input type="hidden" name="orderId" value={view.orderId} />
              {project ? <input type="hidden" name="project" value="1" /> : null}
              <input type="hidden" name="certificateId" value={c.id} />
              <label className={FIELD}>
                <span>Why withdraw it</span>
                <input
                  name="reason"
                  minLength={3}
                  maxLength={500}
                  required
                  className={HUB_CONTROL}
                />
              </label>
              <button type="submit" className={hubCta('outline')}>
                Withdraw
              </button>
            </form>
          ) : null}
        </div>
      ))}
      {isOwner && view.mayAttach ? (
        <CertificateForm
          orderId={view.orderId}
          project={project}
          lines={view.lines}
          idempotencyKey={randomUUID()}
        />
      ) : null}
    </Panel>
  );
}
