// Inviting the seller's own buyers (docs/design/supplier-invites.md §1, §3, Q1): the phone list's
// reader (a number per line, a name after a comma), the invite link on the storefront, the message
// the seller sends from its own phone and its WhatsApp and SMS links, and an invitee's standing in
// words. {Brand} never messages anyone; core-api checks every number again. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Tone } from './orders';

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SupplierInvitesView = Ok<'/v1/orgs/{orgId}/supplier-invites', 'get'>;
export type PhoneInvite = SupplierInvitesView['phones'][number];
export type Invitee = SupplierInvitesView['invitees'][number];
export type SentInvite = Ok<'/v1/orgs/{orgId}/supplier-invites/phones', 'post'>['invites'][number];

/** The API's bounds: 50 numbers a time, a name of at most 60 characters. */
export const MAX_PHONES = 50;
export const MAX_LABEL = 60;

/** Where an invite lands on the storefront; the web app claims the code after sign-in (V3). */
export const JOIN_PATH = '/trade/join';

export interface PhoneLine {
  phone: string;
  label?: string;
}

export type PhonesRead =
  | { ok: true; phones: PhoneLine[] }
  | { ok: false; error: 'phones_none' | 'phones_too_many' }
  | { ok: false; error: 'phones_invalid'; lines: number[] };

/** An Indian mobile: ten digits from 6 to 9, with +91, 91 or 0 in front or not. */
const MOBILE = /^(?:\+?91|0)?([6-9]\d{9})$/;

/** A typed number as +91 and ten digits; null when it is not an Indian mobile. */
export function mobileFrom(text: string): string | null {
  const match = MOBILE.exec(text.replace(/[\s().-]/g, ''));
  return match ? `+91${match[1]}` : null;
}

/**
 * The textarea's numbers: one per line, a name after the first comma, blank lines skipped. A number
 * given twice is sent once (with its first name). Lines that are not mobiles are named by number.
 */
export function phonesFrom(text: unknown): PhonesRead {
  const phones: PhoneLine[] = [];
  const bad: number[] = [];
  const seen = new Set<string>();
  String(text ?? '')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (line === '') return;
      const comma = line.indexOf(',');
      const phone = mobileFrom(comma === -1 ? line : line.slice(0, comma));
      const label = comma === -1 ? '' : line.slice(comma + 1).trim();
      if (!phone || label.length > MAX_LABEL) {
        bad.push(i + 1);
        return;
      }
      if (seen.has(phone)) return;
      seen.add(phone);
      phones.push(label ? { phone, label } : { phone });
    });
  if (bad.length > 0) return { ok: false, error: 'phones_invalid', lines: bad };
  if (phones.length === 0) return { ok: false, error: 'phones_none' };
  if (phones.length > MAX_PHONES) return { ok: false, error: 'phones_too_many' };
  return { ok: true, phones };
}

/** What the form says about lines it could not read: "Line 3" or "Lines 2, 5 and 7". */
export function badLinesText(lines: readonly number[]): string {
  if (lines.length === 0) return '';
  const list =
    lines.length === 1
      ? `Line ${lines[0]} is`
      : `Lines ${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]} are`;
  return `${list} not an Indian mobile number (or the name is over ${MAX_LABEL} characters).`;
}

/** The storefront's join page for an invite code. */
export function inviteLink(webUrl: string, code: string): string {
  const url = new URL(JOIN_PATH, webUrl);
  url.searchParams.set('invite', code);
  return url.toString();
}

/** The message the seller sends from its own phone (Q1): who it is from, why, and the link. */
export function inviteMessage(input: {
  seller: string;
  brand: string;
  link: string;
  name?: string | null | undefined;
}): string {
  const hello = input.name ? `Hello ${input.name},` : 'Hello,';
  return (
    `${hello} this is ${input.seller}. We now take trade orders on ${input.brand}. ` +
    `Open a trade account through our link and your application is fast-tracked: ${input.link}`
  );
}

/** WhatsApp's share sheet with the text, to any chat (the seller's own link). */
export const whatsappShareUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** A WhatsApp chat with one number (digits only, country code first), the text written. */
export const whatsappUrl = (phone: string, text: string) =>
  `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

/** An SMS to one number with the text written (RFC 5724). */
export const smsUrl = (phone: string, text: string) =>
  `sms:${phone}?body=${encodeURIComponent(text)}`;

/** The last four digits as the list shows a number once the answer is gone (V4). */
export const maskedPhone = (last4: string) => `•••• ${last4}`;

/** Network's standings of a trade buyer's business, in the seller's words. */
export const STANDING: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Applying: not sent yet', tone: 'waiting' },
  in_review: { label: 'Applied: in review', tone: 'waiting' },
  verified: { label: 'Verified trade buyer', tone: 'done' },
  rejected: { label: 'Not approved', tone: 'problem' },
  suspended: { label: 'Suspended', tone: 'problem' },
};

/** An invitee's standing: joined but not applied yet, or its business's Network standing. */
export function standing(business: Invitee['business']): { label: string; tone: Tone } {
  if (!business) return { label: 'Joined, not applied yet', tone: 'waiting' };
  return STANDING[business.status] ?? { label: business.status, tone: 'waiting' };
}

/** What the phone form's action answers: the invites made (once), or why none were. */
export interface InviteState {
  invites: SentInvite[];
  error: string | null;
  lines: number[];
}

export const NOT_INVITED: InviteState = { invites: [], error: null, lines: [] };
