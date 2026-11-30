// A trade account's points in words (lib/account/points.ts): why the balance moved, a count.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountPoints = defineCatalogue('libAccountPoints', {
  en: {
    'reason.earned': 'Earned on an order',
    'reason.referral': 'For a referral',
    'reason.redeemed': 'Made into a coupon',
    'reason.expired': 'Expired',
    'reason.reversed': 'Taken back after a return or refund',
    'reason.restored': 'Back from a coupon that was not used',
    adjusted: 'Adjusted',
    points: '{count, plural, one {{points} point} other {{points} points}}',
  },
  hi: {
    'reason.earned': 'एक ऑर्डर पर कमाए',
    'reason.referral': 'रेफ़रल के लिए',
    'reason.redeemed': 'कूपन में बदले गए',
    'reason.expired': 'समय खत्म',
    'reason.reversed': 'वापसी या रिफ़ंड के बाद वापस लिए गए',
    'reason.restored': 'इस्तेमाल न हुए कूपन से वापस आए',
    adjusted: 'समायोजित',
    points: '{count, plural, one {{points} पॉइंट} other {{points} पॉइंट}}',
  },
  kn: {
    'reason.earned': 'ಒಂದು ಆರ್ಡರ್‌ನಲ್ಲಿ ಗಳಿಸಲಾಗಿದೆ',
    'reason.referral': 'ರೆಫರಲ್‌ಗಾಗಿ',
    'reason.redeemed': 'ಕೂಪನ್ ಆಗಿ ಮಾಡಲಾಗಿದೆ',
    'reason.expired': 'ಅವಧಿ ಮುಗಿದಿದೆ',
    'reason.reversed': 'ಹಿಂದಿರುಗಿಸುವಿಕೆ ಅಥವಾ ಮರುಪಾವತಿಯ ನಂತರ ಹಿಂಪಡೆಯಲಾಗಿದೆ',
    'reason.restored': 'ಬಳಸದ ಕೂಪನ್‌ನಿಂದ ವಾಪಸ್ ಬಂದಿವೆ',
    adjusted: 'ಹೊಂದಿಸಲಾಗಿದೆ',
    points: '{count, plural, one {{points} ಪಾಯಿಂಟ್} other {{points} ಪಾಯಿಂಟ್‌ಗಳು}}',
  },
});
