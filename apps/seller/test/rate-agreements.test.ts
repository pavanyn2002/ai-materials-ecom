// A business's own supplier in Seller Hub (rate-agreements.md §6; TD-27): states in words and
// tones, a notice or an error by its code only, and prices in rupees.
import { describe, expect, it } from 'vitest';
import {
  errorOf,
  LINK_STATE,
  noticeOf,
  rupeesText,
  STANDING,
  VERSION_STATE,
} from '../src/lib/rate-agreements';

describe('rate agreements in Seller Hub', () => {
  it('names every state', () => {
    expect(LINK_STATE.active).toEqual({ label: 'Joined', tone: 'safe' });
    expect(STANDING.proposed.tone).toBe('you');
    expect(VERSION_STATE.superseded).toBe('Replaced by a later version');
  });

  it('says only what it wrote', () => {
    expect(noticeOf('joined')).toBe('You joined the business as its supplier.');
    expect(noticeOf('toString')).toBeUndefined();
    expect(noticeOf(undefined)).toBeUndefined();
    expect(errorOf('INVITE_UNKNOWN')).toContain('No invite has that code');
    expect(errorOf('SOMETHING_ELSE')).toBe('That did not work. Try again.');
    expect(errorOf(undefined)).toBeUndefined();
  });

  it('writes prices in rupees with Indian grouping', () => {
    expect(rupeesText('90000')).toBe('₹900');
    expect(rupeesText('12345678')).toBe('₹1,23,456.78');
  });
});
