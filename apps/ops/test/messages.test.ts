// What Ops says after an action: codes in the URL, words on the page.
import { describe, expect, it } from 'vitest';
import { errorCode, errorText, noticeText, withQuery } from '../src/lib/messages';

describe('messages', () => {
  it('reads a known notice and ignores others', () => {
    expect(noticeText('order_confirmed')).toBe('Order confirmed for the seller.');
    expect(noticeText('<script>')).toBeUndefined();
    expect(noticeText(undefined)).toBeUndefined();
  });

  it('puts the API refusals in words, with a fallback', () => {
    expect(errorText('NOT_A_SELLER')).toMatch(/not a seller/i);
    expect(errorText('EWAY_BILL_REQUIRED')).toMatch(/e-way bill/);
    // E-way bills generated at dispatch (gst-services.md G2, §6).
    expect(errorText('VEHICLE_REQUIRED')).toMatch(/vehicle number so we generate/);
    expect(errorText('GST_SERVICES_UNAVAILABLE')).toMatch(/nothing was dispatched/);
    expect(errorText('SOMETHING_NEW')).toBe('That did not work; try again.');
    // Payout retries take two Finance people (SVC-8); a changed payee waits (SVC-17).
    expect(noticeText('payout_retry_requested')).toMatch(/Another Finance person approves/);
    expect(errorText('RETRY_REQUESTED')).toMatch(/already asked/);
    expect(errorText('SUBMERCHANT_OUTDATED')).toMatch(/new payout account/);
    expect(errorText('DAY_NOT_OVER')).toMatch(/yesterday or earlier/);
    // Offers and stock (offers.md §4).
    expect(errorText('LOCATION_CODE_TAKEN')).toMatch(/already has a location/);
    expect(noticeText('location_closed')).toMatch(/leave the buy box/);
    // Inspection reports (inspection-reports.md §3, §7): approval is what the customer receives.
    expect(noticeText('inspection_report_approved')).toMatch(/customer is told/);
    expect(noticeText('inspection_report_pdf_requested')).toMatch(/being made again/);
    expect(errorText('REPORT_SUPERSEDED')).toMatch(/newer inspection/);
    expect(errorText('report_stale')).toMatch(/reload/);
    // A scoped admin's registry change (cities.md I9).
    expect(errorText('SCOPE_WIDER')).toMatch(/work in every city/);
    expect(errorText(undefined)).toBeUndefined();
  });

  it('takes only a well-formed code from an API error', () => {
    expect(errorCode({ error: { code: 'VARIANT_NOT_FOUND' } })).toBe('VARIANT_NOT_FOUND');
    expect(errorCode({ error: { code: 'not a code' } })).toBe('failed');
    expect(errorCode(undefined)).toBe('failed');
  });

  it('builds a path with only the values given', () => {
    expect(withQuery('/x', { notice: 'saved', error: undefined, q: '' })).toBe('/x?notice=saved');
    expect(withQuery('/x', {})).toBe('/x');
  });
});
