// Trade buying extras in words (lib/account/trade-extras.ts): labels, store pickup, reorders.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountTradeExtras = defineCatalogue('libAccountTradeExtras', {
  en: {
    labels: 'For {labels}',
    pickupNotSent:
      'Ready at the store, but your code has not been sent yet. We send it as soon as the seller confirms the order is ready.',
    pickupPreparing:
      'The seller is getting it ready. We send you a code when it is ready to collect.',
    pickupActive:
      'Ready to collect. Give the code we sent you at the seller’s counter; the goods are handed over only with it.',
    pickupLocked:
      'The code was entered wrongly too many times, so it no longer works. Ask for a new one below.',
    collectedOn: 'Collected on {when}.',
    collected: 'Collected.',
    'reorder.active': 'On schedule',
    'reorder.paused': 'Paused',
    'reorder.ended': 'Ended',
    monthly: 'Monthly, on the {day}',
    weekly: '{weeks, plural, one {Every week} other {Every # weeks}}',
  },
  hi: {
    labels: '{labels} के लिए',
    pickupNotSent:
      'स्टोर पर तैयार है, लेकिन आपका कोड अभी भेजा नहीं गया है। विक्रेता के ऑर्डर तैयार होने की पुष्टि करते ही हम इसे भेज देंगे।',
    pickupPreparing:
      'विक्रेता इसे तैयार कर रहा है। लेने के लिए तैयार होने पर हम आपको एक कोड भेजेंगे।',
    pickupActive:
      'लेने के लिए तैयार है। विक्रेता के काउंटर पर हमारा भेजा कोड बताएँ; सामान सिर्फ़ उसी से दिया जाता है।',
    pickupLocked: 'कोड बहुत बार गलत डाला गया, इसलिए यह अब काम नहीं करता। नीचे नया कोड माँगें।',
    collectedOn: '{when} को ले लिया गया।',
    collected: 'ले लिया गया।',
    'reorder.active': 'तय समय पर',
    'reorder.paused': 'रुका हुआ',
    'reorder.ended': 'खत्म',
    monthly: 'हर महीने, {day} तारीख को',
    weekly: '{weeks, plural, one {हर हफ़्ते} other {हर # हफ़्ते में}}',
  },
  kn: {
    labels: '{labels} ಗಾಗಿ',
    pickupNotSent:
      'ಅಂಗಡಿಯಲ್ಲಿ ಸಿದ್ಧವಾಗಿದೆ, ಆದರೆ ನಿಮ್ಮ ಕೋಡ್ ಇನ್ನೂ ಕಳುಹಿಸಿಲ್ಲ. ಆರ್ಡರ್ ಸಿದ್ಧವಾಗಿದೆ ಎಂದು ಮಾರಾಟಗಾರರು ದೃಢೀಕರಿಸಿದ ತಕ್ಷಣ ನಾವು ಅದನ್ನು ಕಳುಹಿಸುತ್ತೇವೆ.',
    pickupPreparing:
      'ಮಾರಾಟಗಾರರು ಇದನ್ನು ಸಿದ್ಧಪಡಿಸುತ್ತಿದ್ದಾರೆ. ತೆಗೆದುಕೊಳ್ಳಲು ಸಿದ್ಧವಾದಾಗ ನಾವು ನಿಮಗೆ ಒಂದು ಕೋಡ್ ಕಳುಹಿಸುತ್ತೇವೆ.',
    pickupActive:
      'ತೆಗೆದುಕೊಳ್ಳಲು ಸಿದ್ಧವಾಗಿದೆ. ಮಾರಾಟಗಾರರ ಕೌಂಟರ್‌ನಲ್ಲಿ ನಾವು ಕಳುಹಿಸಿದ ಕೋಡ್ ನೀಡಿ; ಅದರಿಂದ ಮಾತ್ರ ಸಾಮಾನು ಹಸ್ತಾಂತರಿಸಲಾಗುತ್ತದೆ.',
    pickupLocked:
      'ಕೋಡ್ ಅನ್ನು ಹಲವು ಬಾರಿ ತಪ್ಪಾಗಿ ನಮೂದಿಸಲಾಗಿದೆ, ಹಾಗಾಗಿ ಅದು ಇನ್ನು ಕೆಲಸ ಮಾಡುವುದಿಲ್ಲ. ಕೆಳಗೆ ಹೊಸದನ್ನು ಕೇಳಿ.',
    collectedOn: '{when} ರಂದು ತೆಗೆದುಕೊಳ್ಳಲಾಗಿದೆ.',
    collected: 'ತೆಗೆದುಕೊಳ್ಳಲಾಗಿದೆ.',
    'reorder.active': 'ವೇಳಾಪಟ್ಟಿಯಂತೆ',
    'reorder.paused': 'ತಡೆಹಿಡಿಯಲಾಗಿದೆ',
    'reorder.ended': 'ಮುಗಿದಿದೆ',
    monthly: 'ಪ್ರತಿ ತಿಂಗಳು, {day} ನೇ ತಾರೀಖಿನಂದು',
    weekly: '{weeks, plural, one {ಪ್ರತಿ ವಾರ} other {ಪ್ರತಿ # ವಾರಗಳಿಗೊಮ್ಮೆ}}',
  },
});
