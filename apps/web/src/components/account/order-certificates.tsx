// The seller's test certificates on one order, for the buying side (docs/design/material-proof.md
// P5–P8; TP-06): each certificate with its file, who issued it, where it stands and what the
// latest check saw, and, for one who may check once the goods left, a form to record a check. It
// says what was attached and what was checked, never that the goods are genuine.
import { randomUUID } from 'node:crypto';
import { checkCertificate } from '../../app/account/(signed-in)/orders/certificate-actions';
import { libAccountMaterialProof } from '../../i18n/messages/lib-account-material-proof';
import { getLocale, serverT } from '../../i18n/server';
import {
  evidenceText,
  headingText,
  issuerText,
  noticeText,
  standingText,
  type CertificateNotice,
  type CertificatesView,
} from '../../lib/account/material-proof';
import { CONTROL, FIELD, HINT, TEXT_LINK, cta } from '../ds/styles';
import { Actions, FIELD_ROW, FORM, Notice, Panel, SUBHEAD } from './ds';

/** Whose page it is: the hidden fields the check form carries. */
export type CertificatePlace = { checkoutId: string } | { orgId: string } | { project: true };

export async function OrderCertificates({
  view,
  place,
  canCheck,
  notice,
}: {
  view: CertificatesView;
  place: CertificatePlace;
  canCheck: boolean;
  notice: CertificateNotice | null;
}) {
  const t = serverT(libAccountMaterialProof);
  const locale = await getLocale();
  if (view.certificates.length === 0 && !view.mayCheck) return null;
  const items = (lineNos: readonly number[]) =>
    lineNos.map((n) => view.lines.find((l) => l.lineNo === n)?.description ?? String(n)).join(', ');
  return (
    <Panel id={`certificates-${view.orderId}`} title={t('title')}>
      {notice ? (
        <Notice tone={notice === 'checked' ? 'success' : 'danger'}>
          {noticeText(notice, locale)}
        </Notice>
      ) : null}
      <p className="text-sm text-ink-muted">{t('lede')}</p>
      {view.certificates.length === 0 ? <p className="text-sm">{t('none')}</p> : null}
      {view.certificates.map((c) => (
        <div key={c.id} className="flex flex-col gap-2" data-standing={c.standing}>
          <h3 className={SUBHEAD}>{headingText(c, locale)}</h3>
          <p className="text-sm">
            {issuerText(c, locale)}. {t('covers', { items: items(c.lineNos) })}.{' '}
            {c.file?.url ? (
              <a href={c.file.url} className={TEXT_LINK} target="_blank" rel="noopener noreferrer">
                {t('openFile')}
              </a>
            ) : (
              t('noFile')
            )}
          </p>
          <p className="text-sm font-medium" data-slot="certificate-standing">
            {standingText(c, locale)}
          </p>
          {evidenceText(c, locale) ? (
            <p className="text-xs text-ink-muted">{evidenceText(c, locale)}</p>
          ) : null}
          {canCheck && view.mayCheck && c.standing !== 'withdrawn' ? (
            <form action={checkCertificate} className={FORM}>
              <h4 className="text-sm font-semibold text-ink">{t('checkTitle')}</h4>
              <input type="hidden" name="orderId" value={view.orderId} />
              <input type="hidden" name="certificateId" value={c.id} />
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              {'orgId' in place ? <input type="hidden" name="orgId" value={place.orgId} /> : null}
              {'checkoutId' in place ? (
                <input type="hidden" name="checkoutId" value={place.checkoutId} />
              ) : null}
              <div className={FIELD_ROW}>
                <label className={FIELD}>
                  <span>{t('batchSeen')}</span>
                  <input className={CONTROL} name="batchSeen" maxLength={60} />
                </label>
                <label className={FIELD}>
                  <span>{t('outcome')}</span>
                  <select className={CONTROL} name="outcome" defaultValue="matches">
                    <option value="matches">{t('outcomeMatches')}</option>
                    <option value="mismatch">{t('outcomeMismatch')}</option>
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" name="documentSeen" />
                {t('documentSeen')}
              </label>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" name="markingSeen" />
                {t('markingSeen')}
              </label>
              <label className={FIELD}>
                <span>{t('note')}</span>
                <input className={CONTROL} name="note" minLength={3} maxLength={500} />
              </label>
              <p className={HINT}>{t('checkHint')}</p>
              <Actions>
                <button type="submit" className={cta('outline', 'sm')}>
                  {t('checkSubmit')}
                </button>
              </Actions>
            </form>
          ) : null}
        </div>
      ))}
    </Panel>
  );
}
