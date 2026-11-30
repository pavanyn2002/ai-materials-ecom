// EMI in words (lib/storefront/emi.ts): the product page's "EMI from" line and each plan.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopEmi = defineCatalogue('libShopEmi', {
  en: {
    listAnd: '{items} and {last}',
    emiFrom: 'EMI from {amount}/month',
    emiFromNoCost: 'EMI from {amount}/month · No-cost EMI on {months} months',
    noInterest: 'no interest',
    ratePerYear: '{rate}% a year',
    planNoCost:
      '{monthly} a month for {months} months: no-cost, {brand} pays the {discount} interest',
    planInterest: '{monthly} a month for {months} months, {interest} interest at {rate}',
    planNoInterest: '{monthly} a month for {months} months, no interest',
  },
  hi: {
    listAnd: '{items} और {last}',
    emiFrom: '{amount}/महीना से EMI',
    emiFromNoCost: '{amount}/महीना से EMI · {months} महीनों पर नो-कॉस्ट EMI',
    noInterest: 'कोई ब्याज नहीं',
    ratePerYear: '{rate}% सालाना',
    planNoCost:
      '{months} महीनों तक {monthly} प्रति महीना: नो-कॉस्ट, {discount} का ब्याज {brand} देता है',
    planInterest: '{months} महीनों तक {monthly} प्रति महीना, {rate} पर {interest} ब्याज',
    planNoInterest: '{months} महीनों तक {monthly} प्रति महीना, कोई ब्याज नहीं',
  },
  kn: {
    listAnd: '{items} ಮತ್ತು {last}',
    emiFrom: 'ತಿಂಗಳಿಗೆ {amount} ರಿಂದ EMI',
    emiFromNoCost: 'ತಿಂಗಳಿಗೆ {amount} ರಿಂದ EMI · {months} ತಿಂಗಳುಗಳಿಗೆ ನೋ-ಕಾಸ್ಟ್ EMI',
    noInterest: 'ಬಡ್ಡಿ ಇಲ್ಲ',
    ratePerYear: 'ವರ್ಷಕ್ಕೆ {rate}%',
    planNoCost:
      '{months} ತಿಂಗಳು ತಿಂಗಳಿಗೆ {monthly}: ನೋ-ಕಾಸ್ಟ್, {discount} ಬಡ್ಡಿಯನ್ನು {brand} ಪಾವತಿಸುತ್ತದೆ',
    planInterest: '{months} ತಿಂಗಳು ತಿಂಗಳಿಗೆ {monthly}, {rate} ದರದಲ್ಲಿ {interest} ಬಡ್ಡಿ',
    planNoInterest: '{months} ತಿಂಗಳು ತಿಂಗಳಿಗೆ {monthly}, ಬಡ್ಡಿ ಇಲ್ಲ',
  },
});
