// A business's own supplier in Seller Hub (rate-agreements.md A1, A3, §6; TD-27): what each
// state is called and its tone, and what a notice or an error code says. Pure: unit-tested.
import type { Tone } from './orders';

export type LinkStatus = 'invited' | 'active' | 'withdrawn' | 'ended';
export type Standing = 'proposed' | 'not_yet' | 'active' | 'expired' | 'ended';
export type VersionStatus = 'proposed' | 'confirmed' | 'rejected' | 'withdrawn' | 'superseded';

export const LINK_STATE: Readonly<Record<LinkStatus, { label: string; tone: Tone }>> = {
  invited: { label: 'Invited', tone: 'waiting' },
  active: { label: 'Joined', tone: 'safe' },
  withdrawn: { label: 'Withdrawn', tone: 'done' },
  ended: { label: 'Ended', tone: 'done' },
};

export const STANDING: Readonly<Record<Standing, { label: string; tone: Tone }>> = {
  proposed: { label: 'Waiting for you to confirm', tone: 'you' },
  not_yet: { label: 'Not begun', tone: 'waiting' },
  active: { label: 'In force', tone: 'safe' },
  expired: { label: 'Expired', tone: 'done' },
  ended: { label: 'Ended', tone: 'done' },
};

export const VERSION_STATE: Readonly<Record<VersionStatus, string>> = {
  proposed: 'Waiting for you',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn by the buyer',
  superseded: 'Replaced by a later version',
};

const NOTICES: Readonly<Record<string, string>> = {
  joined: 'You joined the business as its supplier.',
  ended: 'Ended. Orders already placed stand.',
  confirmed: 'Version confirmed: its rates apply to the business’s orders from now.',
  rejected: 'Version rejected; the version before it stays in force.',
};

const ERRORS: Readonly<Record<string, string>> = {
  code: 'Type the 12-character code the business gave you.',
  form: 'That did not work. Open the page again.',
  owners_only: 'Only an owner of your business may do this.',
  INVITE_UNKNOWN: 'No invite has that code. Ask the business for it again.',
  SUPPLIER_ALREADY_LINKED: 'You are already this business’s supplier.',
  SUPPLIER_OWN_BUSINESS: 'Your business cannot be its own supplier.',
  AGREEMENT_CHANGED: 'The agreement changed. Look at it again.',
  AGREEMENT_NOT_OPEN: 'This agreement has ended.',
  AGREEMENT_EXPIRED: 'This version’s last day has passed.',
  RATE_AGREEMENTS_OFF: 'Agreements are switched off just now.',
};

/** A notice's words; undefined for a code we did not write. */
export const noticeOf = (code: string | undefined): string | undefined =>
  code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;

/** An error's words; an unknown code gets the generic text, no code nothing. */
export const errorOf = (code: string | undefined): string | undefined =>
  code ? (Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'That did not work. Try again.') : undefined;

/** Paise as rupees in Indian grouping, for prices on the page. */
export function rupeesText(paise: string): string {
  const value = BigInt(paise);
  const rest = value % 100n;
  const whole = (value / 100n).toLocaleString('en-IN');
  return rest === 0n ? `₹${whole}` : `₹${whole}.${rest.toString().padStart(2, '0')}`;
}
