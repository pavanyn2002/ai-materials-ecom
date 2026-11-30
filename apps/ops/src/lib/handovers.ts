// A marketplace order's handovers as Ops read them (docs/design/handover.md H1 to H6, TD-19;
// ops-order-operations.md, FS-01): who handed the goods to whom, where, with what proof, and a
// dispute with its exception in the workspace. Read only: a dispute is worked in the exception.
// Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type Handover = Ok<'/admin/seller-orders/{id}/handovers'>['handovers'][number];

const KIND: Record<Handover['kind'], string> = {
  delivery: 'Delivered at the site',
  pickup: 'Collected at the counter',
};

/** The strongest proof first (H3): a code checked, a signature, else photos. */
const METHOD: Record<Handover['method'], { label: string; tone: Tone }> = {
  code: { label: 'Code checked', tone: 'success' },
  signature: { label: 'Signed for', tone: 'info' },
  photo: { label: 'Photos only', tone: 'warning' },
};

const HANDED_BY: Record<Handover['handedByType'], string> = {
  seller: 'The seller',
  carrier: 'The carrier',
  staff: 'Our staff',
};

const RECEIVER: Record<Handover['receiverRole'], string> = {
  buyer: 'the buyer',
  collector: 'the named collector',
  site_staff: 'the site’s staff',
  other: 'someone else',
};

const ID_KIND: Record<NonNullable<Handover['collectorId']>['kind'], string> = {
  aadhaar: 'Aadhaar',
  driving_licence: 'Driving licence',
  voter_id: 'Voter ID',
  pan: 'PAN',
  passport: 'Passport',
  employee_id: 'Employee ID',
  other: 'Another document',
};

export interface HandoverView {
  id: string;
  title: string;
  method: { label: string; tone: Tone };
  /** "The seller handed it to Ravi (the site's staff)". */
  who: string;
  /** The document a collector showed, its last four characters only. */
  document: string | null;
  /** Where it was recorded, as a map link's coordinates; null when not recorded. */
  where: { lat: number; lng: number } | null;
  photoIds: string[];
  signatureId: string | null;
  at: string;
  /** Part of an order sent in parts (goods-receiving.md R1). */
  part: string | null;
  dispute: { reason: string; at: string; exceptionId: string } | null;
}

export function handoverView(h: Handover): HandoverView {
  return {
    id: h.id,
    title: KIND[h.kind],
    method: METHOD[h.method],
    who: `${HANDED_BY[h.handedByType]} handed it to ${h.receivedBy} (${RECEIVER[h.receiverRole]})`,
    document: h.collectorId ? `${ID_KIND[h.collectorId.kind]} ending ${h.collectorId.last4}` : null,
    where: h.where,
    photoIds: h.photoIds,
    signatureId: h.signatureMediaId,
    at: h.at,
    part: h.dispatchId,
    dispute: h.dispute
      ? { reason: h.dispute.reason, at: h.dispute.disputedAt, exceptionId: h.dispute.exceptionId }
      : null,
  };
}

/** Where a handover was recorded, to five places (about a metre). */
export const whereWords = (where: { lat: number; lng: number }) =>
  `${where.lat.toFixed(5)}, ${where.lng.toFixed(5)}`;
