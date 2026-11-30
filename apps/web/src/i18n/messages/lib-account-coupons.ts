// A coupon in words: what it takes off, the cart it needs and when it ends.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountCoupons = defineCatalogue('libAccountCoupons', {
  en: {
    terms: '{amount} off, until {date}',
    termsWithMinimum: '{amount} off a cart of {minimum} or more, until {date}',
  },
  hi: {
    terms: '{amount} की छूट, {date} तक',
    termsWithMinimum: '{minimum} या उससे ज़्यादा के कार्ट पर {amount} की छूट, {date} तक',
  },
  kn: {
    terms: '{amount} ರಿಯಾಯಿತಿ, {date} ರವರೆಗೆ',
    termsWithMinimum: '{minimum} ಅಥವಾ ಹೆಚ್ಚಿನ ಕಾರ್ಟ್‌ಗೆ {amount} ರಿಯಾಯಿತಿ, {date} ರವರೆಗೆ',
  },
});
