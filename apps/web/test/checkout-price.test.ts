// The shop checkout's price check (docs/design/promotions.md §7): the amount the page showed goes
// with the order, and a price that changed meanwhile (PRICE_CHANGED) is said in words with the
// amount the checkout now asks for, from the cart priced again, never from the URL.
import { describe, expect, it } from 'vitest';
import { expectedPay, priceChangedText } from '../src/lib/account/checkout';
import { errorText } from '../src/lib/account/messages';

describe('the amount the checkout showed', () => {
  it('goes with the order as whole paise, or not at all', () => {
    expect(expectedPay('531000')).toBe('531000');
    expect(expectedPay('0')).toBe('0');
    for (const bad of [null, undefined, '', '-1', '01', '5310.00', '₹5,310', 'x', 531000]) {
      expect(expectedPay(bad)).toBeNull();
    }
  });
});

describe('a price that changed', () => {
  it('says nothing was taken and what the customer now pays', () => {
    expect(priceChangedText('590000', 'en')).toBe(
      'The price changed while you were checking out: an offer ended or ran out. Nothing was taken. You now pay ₹5,900. Check the amount below and place the order again.',
    );
  });

  it('leaves the amount out when the cart has none to show', () => {
    const text = priceChangedText(null, 'en');
    expect(text).not.toContain('You now pay');
    expect(text).toContain('Nothing was taken.');
    expect(priceChangedText('nope', 'en')).toBe(text);
  });

  it('has its words among the account’s errors too', () => {
    expect(errorText('PRICE_CHANGED', 'en')).toBe(priceChangedText(null, 'en'));
  });
});
