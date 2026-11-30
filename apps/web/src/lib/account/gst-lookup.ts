// The GSTIN lookup as the signed-in customer, for a trade account (docs/design/gst-services.md §3): core-api asks the GST
// records, 20 lookups a minute each. Read when the page comes back from "Fill from GST records".
import 'server-only';
import { gstFill, gstinFrom, kept, type GstAnswer, type GstFill } from './gst-fill';
import { coreApi } from './session';

/** The lookup's answer; a core-api that cannot be reached is the records being unavailable. */
export async function lookupGstin(token: string, gstin: string): Promise<GstAnswer> {
  const api = coreApi(token);
  try {
    const { data, response } = await api.GET('/v1/gst/gstins/{gstin}', {
      params: { path: { gstin } },
    });
    return { status: response.status, record: data };
  } catch {
    // The person is told the records are unavailable and types the details (gst-services.md §6).
    return { status: 503 };
  }
}

/** The fill the page's address asks for (`gst=fill`), or null when it asks for none. */
export async function gstFillOf(
  token: string,
  params: Record<string, string | string[] | undefined>,
): Promise<GstFill | null> {
  if (kept(params, 'gst') !== 'fill') return null;
  const typed = kept(params, 'gstin') ?? '';
  const gstin = gstinFrom(typed);
  return gstFill(typed, gstin ? await lookupGstin(token, gstin) : null);
}
