// Brand-authorisation letters in Seller Hub (docs/design/buyer-extras.md DL8–DL10; FG-13): a
// seller whose brand is not on the platform uploads the brand's letter, Ops verify it, and while it
// is verified and in force the seller's listings of the brand show it as authorised. The upload
// form's reader and the words for statuses and refusals. Pure: unit-tested; core-api checks
// everything again.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Tone } from './orders';
import { statesFrom } from './supply';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type LetterView = Ok<'/v1/orgs/{orgId}/brand-letters'>['letters'][number];
export type LetterStatus = LetterView['status'];
export type LetterRole = LetterView['role'];

export const LETTER_ROLES: readonly LetterRole[] = ['distributor', 'dealer'];

/** Each status in words, with its tone. */
export const LETTER_STATUS: Record<LetterStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for Ops to check', tone: 'waiting' },
  verified: { label: 'Verified', tone: 'done' },
  rejected: { label: 'Not accepted', tone: 'problem' },
  revoked: { label: 'Revoked by Ops', tone: 'problem' },
  withdrawn: { label: 'Withdrawn', tone: 'safe' },
};

/** A letter the seller may still withdraw: pending or verified. */
export const isLive = (status: LetterStatus) => status === 'pending' || status === 'verified';

/** Whether a verified letter is in force on `today` (YYYY-MM-DD): its last day included. */
export const inForce = (l: Pick<LetterView, 'status' | 'validUntil'>, today: string) =>
  l.status === 'verified' && l.validUntil >= today;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

export interface LetterBody {
  brand: string;
  role: LetterRole;
  stateCodes: string[];
  fileId: string;
  issuedOn: string;
  validUntil: string;
}

export type LetterRead = { ok: true; body: LetterBody } | { ok: false; error: string };

/** The upload form as the API's body, or the error code for the first fault. */
export function letterFrom(form: FormData): LetterRead {
  const brand = String(form.get('brand') ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (brand.length < 2 || brand.length > 80) return { ok: false, error: 'letter_brand' };
  const role = String(form.get('role') ?? '');
  if (role !== 'distributor' && role !== 'dealer') return { ok: false, error: 'form' };
  const states = statesFrom(form.get('states'));
  if (!states.ok) return { ok: false, error: states.error };
  const fileId = String(form.get('fileId') ?? '');
  if (!MEDIA_ID.test(fileId)) return { ok: false, error: 'letter_file' };
  const issuedOn = String(form.get('issuedOn') ?? '');
  const validUntil = String(form.get('validUntil') ?? '');
  if (!DAY.test(issuedOn) || !DAY.test(validUntil) || validUntil < issuedOn) {
    return { ok: false, error: 'letter_until_before_issue' };
  }
  return {
    ok: true,
    body: { brand, role, stateCodes: states.codes, fileId, issuedOn, validUntil },
  };
}

/**
 * The code to show for a refused upload: a `LETTER_INVALID` names its problem
 * (`letter_expired`, …); anything else is its own code.
 */
export function letterErrorCode(error: unknown): string {
  const body = error as { error?: { code?: unknown; details?: { problem?: unknown } } } | undefined;
  const code = body?.error?.code;
  const problem = body?.error?.details?.problem;
  if (code === 'LETTER_INVALID' && typeof problem === 'string' && /^[a-z_]{2,40}$/.test(problem)) {
    return `letter_${problem}`;
  }
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'failed';
}
