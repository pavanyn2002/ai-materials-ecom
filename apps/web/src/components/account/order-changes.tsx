// Changing an unpaid order and its payment receipt (docs/design/buyer-extras.md DL2–DL7; FG-13):
// while a personal order waits for payment, each line with a quantity to change (0 drops it), priced
// again by the server when saved; or why it cannot be changed. Once paid, the receipt's PDF: asked
// for, then its link once Media has it ready.
import {
  changeOrder,
  downloadReceipt,
} from '../../app/account/(signed-in)/orders/buyer-extras-actions';
import { accountBuyerExtras } from '../../i18n/messages/account-buyer-extras';
import { requestLocale, serverT } from '../../i18n/server';
import { editReasonText, quantityField, type EditView } from '../../lib/account/buyer-extras';
import { rupees } from '../../lib/account/format';
import { errorText, noticeText } from '../../lib/account/messages';
import type { StatementPdf } from '../../lib/account/trade-extras';
import { CONTROL, FIELD, cta } from '../ds/styles';
import { AutoRefresh } from './auto-refresh';
import { Actions, FIELD_ROW, FORM, INLINE_LINK, Muted, Notice, Panel } from './ds';

/** How long the page reads a rendering receipt again before asking for a reload. */
const PDF_WAIT_SECONDS = 120;

export function ChangeOrder({ checkoutId, view }: { checkoutId: string; view: EditView }) {
  const t = serverT(accountBuyerExtras);
  const locale = requestLocale();
  if (view.lines.length === 0) return null;
  return (
    <Panel id="change" title={t('changeTitle')}>
      {view.editable ? (
        <form action={changeOrder} className={FORM}>
          <input type="hidden" name="checkoutId" value={checkoutId} />
          <p className="text-sm text-ink-muted">{t('changeIntro')}</p>
          <div className={FIELD_ROW}>
            {view.lines.map((line) => (
              <label key={quantityField(line)} className={FIELD}>
                <span>
                  {t('changeLine', {
                    item: line.description,
                    seller: line.sellerName,
                    price: rupees(line.unitPricePaise),
                  })}
                </span>
                <input
                  className={CONTROL}
                  type="number"
                  name={quantityField(line)}
                  defaultValue={line.quantity}
                  min={0}
                  max={10_000}
                  step={1}
                  inputMode="numeric"
                  aria-label={t('changeQuantity', { item: line.description })}
                />
              </label>
            ))}
          </div>
          <Actions>
            <button type="submit" className={cta('brand', 'md')}>
              {t('changeSubmit')}
            </button>
          </Actions>
        </form>
      ) : (
        <Muted>{editReasonText(view.reason, locale)}</Muted>
      )}
    </Panel>
  );
}

export function PaymentReceipt({
  checkoutId,
  pdf,
  href,
}: {
  checkoutId: string;
  /** The receipt asked for, as Media answers for it; null before one is asked. */
  pdf: StatementPdf | null;
  href: string;
}) {
  const t = serverT(accountBuyerExtras);
  const locale = requestLocale();
  return (
    <Panel id="receipt" title={t('receiptTitle')}>
      <p className="text-sm text-ink-muted">{t('receiptIntro')}</p>
      {pdf?.kind === 'failed' ? (
        <Notice tone="danger">{errorText(pdf.error, locale)}</Notice>
      ) : null}
      {pdf?.kind === 'pending' ? (
        <Notice tone="info" role={undefined}>
          <p>{noticeText('receipt_pdf_pending', locale)}</p>
          <AutoRefresh stopAfterSeconds={PDF_WAIT_SECONDS} />
        </Notice>
      ) : null}
      {pdf?.kind === 'ready' ? (
        <Notice tone="success">
          {t.rich('receiptReady', {
            link: (chunks) => (
              <a href={href} className={INLINE_LINK}>
                {chunks}
              </a>
            ),
          })}
        </Notice>
      ) : null}
      <form action={downloadReceipt}>
        <input type="hidden" name="checkoutId" value={checkoutId} />
        <Actions>
          <button type="submit" className={cta('outline', 'md')}>
            {t('receiptDownload')}
          </button>
        </Actions>
      </form>
    </Panel>
  );
}
