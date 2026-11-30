// Inviting the seller's own buyers (supplier-invites.md §1, §3, Q1, V4): the phone list's reader,
// the invite link, the message and its WhatsApp and SMS links, the masked number and an invitee's
// standing in words.
import { describe, expect, it } from 'vitest';
import {
  badLinesText,
  inviteLink,
  inviteMessage,
  MAX_PHONES,
  maskedPhone,
  mobileFrom,
  phonesFrom,
  smsUrl,
  standing,
  type Invitee,
  STANDING,
  whatsappShareUrl,
  whatsappUrl,
} from '../src/lib/invites';
import { ERRORS } from '../src/lib/messages';

type Standing = NonNullable<Invitee['business']>['status'];
describe('mobileFrom', () => {
  it.each([
    ['9845012345', '+919845012345'],
    ['98450 12345', '+919845012345'],
    ['+91 98450-12345', '+919845012345'],
    ['919845012345', '+919845012345'],
    ['09845012345', '+919845012345'],
    ['(984) 501.2345', '+919845012345'],
  ])('reads %s as %s', (typed, e164) => {
    expect(mobileFrom(typed)).toBe(e164);
  });

  it.each(['5845012345', '984501234', '98450123456', '+1 9845012345', 'ninety', ''])(
    'refuses %s',
    (typed) => {
      expect(mobileFrom(typed)).toBeNull();
    },
  );
});

describe('phonesFrom', () => {
  it('reads numbers one per line with an optional name after a comma', () => {
    expect(phonesFrom('98450 12345, Ravi Interiors\n+91 99000 54321')).toEqual({
      ok: true,
      phones: [{ phone: '+919845012345', label: 'Ravi Interiors' }, { phone: '+919900054321' }],
    });
  });

  it('keeps commas inside the name and drops an empty one', () => {
    expect(phonesFrom('9845012345, Ravi, Site 4\n9900054321,  ')).toEqual({
      ok: true,
      phones: [{ phone: '+919845012345', label: 'Ravi, Site 4' }, { phone: '+919900054321' }],
    });
  });

  it('skips blank lines and Windows line ends', () => {
    expect(phonesFrom('\r\n  \r\n9845012345\r\n\r\n')).toEqual({
      ok: true,
      phones: [{ phone: '+919845012345' }],
    });
  });

  it('sends a number given twice once, with its first name', () => {
    expect(phonesFrom('9845012345, Ravi\n+91 98450 12345, Other')).toEqual({
      ok: true,
      phones: [{ phone: '+919845012345', label: 'Ravi' }],
    });
  });

  it('names the lines it could not read, counting blank ones', () => {
    expect(phonesFrom('9845012345\n\n12345\n9900054321\nnot a number, Ravi')).toEqual({
      ok: false,
      error: 'phones_invalid',
      lines: [3, 5],
    });
  });

  it('refuses a name over 60 characters', () => {
    expect(phonesFrom(`9845012345, ${'x'.repeat(61)}`)).toEqual({
      ok: false,
      error: 'phones_invalid',
      lines: [1],
    });
    expect(phonesFrom(`9845012345, ${'x'.repeat(60)}`).ok).toBe(true);
  });

  it('needs at least one number', () => {
    expect(phonesFrom('')).toEqual({ ok: false, error: 'phones_none' });
    expect(phonesFrom(null)).toEqual({ ok: false, error: 'phones_none' });
    expect(phonesFrom('\n \n')).toEqual({ ok: false, error: 'phones_none' });
  });

  it('takes up to 50 numbers a time', () => {
    const numbers = (n: number) =>
      Array.from({ length: n }, (_, i) => `98450${String(i).padStart(5, '0')}`).join('\n');
    const fifty = phonesFrom(numbers(MAX_PHONES));
    expect(fifty.ok && fifty.phones).toHaveLength(50);
    expect(phonesFrom(numbers(MAX_PHONES + 1))).toEqual({ ok: false, error: 'phones_too_many' });
  });

  it('has words for each of its refusals', () => {
    expect(ERRORS.phones_none).toBeDefined();
    expect(ERRORS.phones_too_many).toBeDefined();
    expect(ERRORS.PHONES_INVALID).toBeDefined();
  });
});

describe('badLinesText', () => {
  it('names one line, or several with "and"', () => {
    expect(badLinesText([])).toBe('');
    expect(badLinesText([3])).toMatch(/^Line 3 is not an Indian mobile number/);
    expect(badLinesText([2, 5, 7])).toMatch(/^Lines 2, 5 and 7 are not/);
  });
});

describe('invite links', () => {
  it('points at the storefront’s join page with the code', () => {
    expect(inviteLink('https://shop.example.in', 'AB12CD34')).toBe(
      'https://shop.example.in/trade/join?invite=AB12CD34',
    );
    expect(inviteLink('https://shop.example.in/', 'AB12CD34')).toBe(
      'https://shop.example.in/trade/join?invite=AB12CD34',
    );
  });

  it('writes the message from the seller, by name when it has one', () => {
    const link = 'https://shop.example.in/trade/join?invite=AB12CD34';
    const named = inviteMessage({ seller: 'Sharma Tiles', brand: 'Brand', link, name: 'Ravi' });
    expect(named).toMatch(/^Hello Ravi, this is Sharma Tiles\./);
    expect(named).toContain('on Brand');
    expect(named.endsWith(link)).toBe(true);
    expect(inviteMessage({ seller: 'Sharma Tiles', brand: 'Brand', link, name: null })).toMatch(
      /^Hello, this is/,
    );
  });

  it('builds WhatsApp and SMS links with the text encoded', () => {
    const text = 'Hello Ravi & co: https://x.in/trade/join?invite=AB12CD34';
    const encoded = encodeURIComponent(text);
    expect(whatsappShareUrl(text)).toBe(`https://wa.me/?text=${encoded}`);
    expect(whatsappUrl('+919845012345', text)).toBe(`https://wa.me/919845012345?text=${encoded}`);
    expect(smsUrl('+919845012345', text)).toBe(`sms:+919845012345?body=${encoded}`);
    expect(encoded).not.toContain('&');
  });

  it('shows a number by its last four digits', () => {
    expect(maskedPhone('2345')).toBe('•••• 2345');
  });
});

describe('standing', () => {
  it('says an invitee who has not applied joined only', () => {
    expect(standing(null)).toEqual({ label: 'Joined, not applied yet', tone: 'waiting' });
  });

  it.each<[Standing, string, string]>([
    ['draft', 'Applying: not sent yet', 'waiting'],
    ['in_review', 'Applied: in review', 'waiting'],
    ['verified', 'Verified trade buyer', 'done'],
    ['rejected', 'Not approved', 'problem'],
    ['suspended', 'Suspended', 'problem'],
  ])('words Network’s %s', (status, label, tone) => {
    expect(standing({ name: 'Ravi Interiors', status })).toEqual({ label, tone });
  });

  it('covers every Network standing and shows an unknown one as given', () => {
    expect(Object.keys(STANDING).sort()).toEqual(
      ['draft', 'in_review', 'rejected', 'suspended', 'verified'].sort(),
    );
    // A standing Network adds after this build reaches it before its next release.
    const later = 'archived' as unknown as Standing;
    expect(standing({ name: 'X', status: later })).toEqual({
      label: 'archived',
      tone: 'waiting',
    });
  });
});
