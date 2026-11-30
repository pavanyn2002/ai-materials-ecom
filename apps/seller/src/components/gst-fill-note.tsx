// What "Fill from GST records" did, beside the GSTIN (gst-services.md §3): which fields came from
// the records, or why nothing was filled. Announced to screen readers. In the app's look
// (TF-UI-40): @brand/site-ui's Alert, and a small mark in the info colour on a filled field.
import { gstFillText, type GstFill } from '../lib/gst-fill';
import { Alert } from './ds';
import { AlertIcon, CheckIcon } from './icons';

export function GstFillNote({ fill }: { fill: GstFill | null }) {
  if (!fill) return null;
  const { text, refused } = gstFillText(fill);
  return refused ? (
    <Alert tone="danger" icon={<AlertIcon />} id="gst-fill-note">
      <strong>Nothing filled.</strong> {text}
    </Alert>
  ) : (
    <Alert tone="success" icon={<CheckIcon />} id="gst-fill-note">
      {text}
    </Alert>
  );
}

/** The mark on a field the records filled. */
export function FromGst({ shown }: { shown: boolean }) {
  return shown ? (
    <small className="text-xs font-medium text-info-fg">From the GST records</small>
  ) : null;
}
