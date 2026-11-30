import { describe, expect, it } from 'vitest';
import { shownContact } from '../src/app/account/sign-in/contact';

describe('the sign-in contact (R1-52)', () => {
  it('shows back an email or a phone number', () => {
    expect(shownContact('asha@example.com')).toBe('asha@example.com');
    expect(shownContact('+91 98450 12345')).toBe('+91 98450 12345');
  });

  it('shows nothing that is not shaped like one', () => {
    expect(shownContact(undefined)).toBeUndefined();
    expect(shownContact('<script>')).toBeUndefined();
    expect(shownContact('Call us now on this number: 1800 000 000 for a prize!')).toBeUndefined();
  });
});
