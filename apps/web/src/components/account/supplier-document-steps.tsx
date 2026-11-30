// What a business does with a supplier's document it recorded (docs/design/invoice-matching.md M6;
// procurement-screens.md, FS-02): a draft confirmed once every figure is ticked as checked, and a
// document not yet withdrawn withdrawn with a reason (record it again to correct it). Each form
// carries the version shown, so a change since is refused. The supplier's own documents take none.
import {
  confirmSupplierDocument,
  withdrawSupplierDocument,
} from '../../app/account/(signed-in)/purchases/documents/actions';
import { accountSupplierDocuments } from '../../i18n/messages/account-supplier-documents';
import { serverT } from '../../i18n/server';
import { MAX_REASON, type SupplierDocumentView } from '../../lib/account/supplier-documents';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD } from '../ds/styles';
import { cn } from '@brand/site-ui';

export function SupplierDocumentSteps({
  doc,
  orgId,
  orderId = null,
  outsidePoId = null,
}: {
  doc: Pick<SupplierDocumentView, 'id' | 'number' | 'status' | 'version' | 'recordedSide'>;
  orgId: string;
  orderId?: string | null;
  /** FG-23: an outside order's document. */
  outsidePoId?: string | null;
}) {
  const t = serverT(accountSupplierDocuments);
  if (doc.recordedSide !== 'buyer' || doc.status === 'withdrawn') return null;
  const shown = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      {orderId ? <input type="hidden" name="orderId" value={orderId} /> : null}
      {outsidePoId ? <input type="hidden" name="outsidePoId" value={outsidePoId} /> : null}
      <input type="hidden" name="documentId" value={doc.id} />
      <input type="hidden" name="version" value={doc.version} />
    </>
  );
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-3">
      {doc.status === 'draft' ? (
        <form action={confirmSupplierDocument} className="flex flex-wrap items-center gap-3">
          {shown}
          <label className={cn(CHECK, 'text-sm')}>
            <input type="checkbox" name="checked" className={CHECK_BOX} required />
            <span>{t('confirmCheck')}</span>
          </label>
          <button
            type="submit"
            className={cta('brand', 'sm')}
            aria-label={t('confirmTitle', { number: doc.number })}
          >
            {t('confirm')}
          </button>
        </form>
      ) : null}
      <details className="min-w-0">
        <summary className="text-sm text-ink">{t('withdrawTitle', { number: doc.number })}</summary>
        <form action={withdrawSupplierDocument} className="mt-2 flex flex-col gap-2">
          {shown}
          <label className={FIELD}>
            <span>{t('withdrawReason')}</span>
            <textarea
              className={CONTROL}
              name="reason"
              required
              minLength={3}
              maxLength={MAX_REASON}
              rows={2}
            />
          </label>
          <button type="submit" className={cn(cta('outline', 'sm'), 'self-start')}>
            {t('withdraw')}
          </button>
        </form>
      </details>
    </div>
  );
}
