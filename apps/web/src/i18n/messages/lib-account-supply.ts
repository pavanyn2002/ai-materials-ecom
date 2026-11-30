// A dealer's upstream catalogue in words (lib/account/supply.ts): prices and tiers.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountSupply = defineCatalogue('libAccountSupply', {
  en: {
    listPrice: '{price} a {unit} before GST',
    dealerPrice: '{price} a {unit} before GST, {off}% off {list}',
    noTier: 'No tier: list prices',
    tier: '{tier} tier',
  },
  hi: {
    listPrice: 'GST से पहले {price} प्रति {unit}',
    dealerPrice: 'GST से पहले {price} प्रति {unit}, {list} पर {off}% छूट',
    noTier: 'कोई टियर नहीं: सूची कीमतें',
    tier: '{tier} टियर',
  },
  kn: {
    listPrice: 'GST ಗೆ ಮೊದಲು ಪ್ರತಿ {unit} ಗೆ {price}',
    dealerPrice: 'GST ಗೆ ಮೊದಲು ಪ್ರತಿ {unit} ಗೆ {price}, {list} ಮೇಲೆ {off}% ರಿಯಾಯಿತಿ',
    noTier: 'ಯಾವುದೇ ಶ್ರೇಣಿ ಇಲ್ಲ: ಪಟ್ಟಿ ಬೆಲೆಗಳು',
    tier: '{tier} ಶ್ರೇಣಿ',
  },
});
