'use server';
// Grounded assistance on the web (docs/design/grounded-assistance.md §5; plan TD-20): asking
// for the AI note on a BOQ row's substitutes or on an RFQ's comparison (its answer is the form's
// state, shown once, never stored), and the buyer's approval of a substitute. Each checks the
// session and calls core-api as the customer, which judges everything again; the place is the
// visitor's own, as the cart's forms read it.
import { redirect } from 'next/navigation';
import {
  BOQ_ID,
  readApproval,
  readNote,
  RFQ_ID,
  rowNoOf,
  substitutesHref,
  type NoteState,
} from '../../../../lib/account/assist';
import { errorCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { visitorPlace } from '../../../../lib/site-data';

const LIST = '/account/boqs';

const placeBody = async () => {
  const { place } = await visitorPlace();
  return { city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) };
};

/** The note on a row's substitutes: core-api's answer, or `unavailable` when the call failed. */
export async function explainSubstitutes(_previous: NoteState, form: FormData): Promise<NoteState> {
  const boqId = String(form.get('boqId') ?? '');
  const rowNo = rowNoOf(String(form.get('rowNo') ?? ''));
  if (!BOQ_ID.test(boqId) || rowNo === null) return 'unavailable';
  const customer = await requireCustomer(substitutesHref(boqId, rowNo));
  try {
    const { data } = await coreApi(customer.token).POST(
      '/v1/boqs/{id}/rows/{rowNo}/substitutes/note',
      { params: { path: { id: boqId, rowNo } }, body: await placeBody() },
    );
    return readNote(data);
  } catch {
    return 'unavailable';
  }
}

/** The note on an RFQ's comparison, as above. */
export async function explainComparison(_previous: NoteState, form: FormData): Promise<NoteState> {
  const rfqId = String(form.get('rfqId') ?? '');
  if (!RFQ_ID.test(rfqId)) return 'unavailable';
  const customer = await requireCustomer(`/account/rfqs/${rfqId}`);
  try {
    const { data } = await coreApi(customer.token).POST('/v1/rfqs/{id}/comparison/note', {
      params: { path: { id: rfqId } },
    });
    return readNote(data);
  } catch {
    return 'unavailable';
  }
}

/**
 * The buyer approves a substitute for a row, with the differences they ticked. core-api works the
 * differences out again and refuses when one that matters was not accepted or has changed; the
 * page then shows them as they stand.
 */
export async function approveSubstitution(form: FormData) {
  const parsed = readApproval(form);
  if (!parsed) redirect(LIST);
  const page = substitutesHref(parsed.boqId, parsed.rowNo, parsed.orgId);
  const customer = await requireCustomer(page);
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/boqs/{id}/rows/{rowNo}/substitution',
    {
      params: { path: { id: parsed.boqId, rowNo: parsed.rowNo } },
      body: { ...(await placeBody()), ...parsed.body },
    },
  );
  const join = page.includes('?') ? '&' : '?';
  redirect(
    `${page}${join}${new URLSearchParams(data ? { done: '1' } : { error: errorCode(error) }).toString()}`,
  );
}
