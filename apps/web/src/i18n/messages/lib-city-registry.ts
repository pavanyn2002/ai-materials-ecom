// What a city page says it is (lib/city-registry.ts), by the registry's status.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libCityRegistry = defineCatalogue('libCityRegistry', {
  en: {
    live: 'We work here',
    planned: 'Coming soon',
    paused: 'Not taking new work for now',
  },
  hi: {
    live: 'हम यहाँ काम करते हैं',
    planned: 'जल्द आ रहे हैं',
    paused: 'अभी नया काम नहीं ले रहे',
  },
  kn: {
    live: 'ನಾವು ಇಲ್ಲಿ ಕೆಲಸ ಮಾಡುತ್ತೇವೆ',
    planned: 'ಶೀಘ್ರದಲ್ಲೇ ಬರಲಿದೆ',
    paused: 'ಸದ್ಯಕ್ಕೆ ಹೊಸ ಕೆಲಸ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿಲ್ಲ',
  },
});
