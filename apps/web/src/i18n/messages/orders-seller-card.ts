// Who sells it (components/account/seller-card.tsx): the seller's name, GSTIN or Udyam number,
// rating and customer care (its own when given, and ours always; consumer-protection-2026.md CP1,
// CP3).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersSellerCard = defineCatalogue('ordersSellerCard', {
  en: {
    noReviews: 'No reviews yet',
    rating: '{average} of 5 from {count, plural, one {# review} other {# reviews}}',
    soldBy: 'Sold by',
    gstin: 'GSTIN {gstin}',
    udyam: 'Not GST-registered · Udyam {udyam}',
    unregistered: 'Not GST-registered',
    care: '{rating} · Customer care: <link>{brand} support</link>',
    careOwn: '{rating} · Customer care: {contact}, or <link>{brand} support</link>',
  },
  hi: {
    noReviews: 'अभी कोई समीक्षा नहीं',
    rating: '{count, plural, one {# समीक्षा} other {# समीक्षाओं}} से 5 में से {average}',
    soldBy: 'विक्रेता',
    gstin: 'GSTIN {gstin}',
    udyam: 'GST में पंजीकृत नहीं · उद्यम {udyam}',
    unregistered: 'GST में पंजीकृत नहीं',
    care: '{rating} · ग्राहक सेवा: <link>{brand} सहायता</link>',
    careOwn: '{rating} · ग्राहक सेवा: {contact}, या <link>{brand} सहायता</link>',
  },
  kn: {
    noReviews: 'ಇನ್ನೂ ಯಾವ ವಿಮರ್ಶೆಗಳಿಲ್ಲ',
    rating: '{count, plural, one {# ವಿಮರ್ಶೆಯಿಂದ} other {# ವಿಮರ್ಶೆಗಳಿಂದ}} 5 ರಲ್ಲಿ {average}',
    soldBy: 'ಮಾರಾಟಗಾರರು',
    gstin: 'GSTIN {gstin}',
    udyam: 'GST ನೋಂದಾಯಿತವಲ್ಲ · ಉದ್ಯಮ್ {udyam}',
    unregistered: 'GST ನೋಂದಾಯಿತವಲ್ಲ',
    care: '{rating} · ಗ್ರಾಹಕ ಸೇವೆ: <link>{brand} ಸಹಾಯ</link>',
    careOwn: '{rating} · ಗ್ರಾಹಕ ಸೇವೆ: {contact}, ಅಥವಾ <link>{brand} ಸಹಾಯ</link>',
  },
});
