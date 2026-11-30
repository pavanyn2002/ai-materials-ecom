// What "Fill from GST records" did, beside the trade application's GSTIN (gst-services.md §3), in
// the site's look (TF-UI-40): which fields came from the records, or why nothing was filled.
// Announced to screen readers.
import { Badge } from '@brand/site-ui';
import { accountCommonWidgets } from '../../i18n/messages/account-common-widgets';
import { requestLocale, serverT } from '../../i18n/server';
import { gstFillText, type GstFill } from '../../lib/account/gst-fill';
import { Notice } from './ds';

export function GstFillNote({ fill }: { fill: GstFill | null }) {
  if (!fill) return null;
  const t = serverT(accountCommonWidgets);
  const { text, refused } = gstFillText(fill, requestLocale());
  return refused ? (
    <Notice tone="danger" id="gst-fill-note">
      {t('gstNothingFilled', { text })}
    </Notice>
  ) : (
    <Notice tone="success" id="gst-fill-note">
      {text}
    </Notice>
  );
}

/** The mark on a field the records filled. */
export function FromGst({ shown }: { shown: boolean }) {
  return shown ? (
    <Badge tone="info" className="self-start">
      {serverT(accountCommonWidgets)('fromGst')}
    </Badge>
  ) : null;
}
