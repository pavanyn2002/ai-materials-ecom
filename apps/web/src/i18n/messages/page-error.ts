// The page shown when a page's data did not load (a service answered with an error or not at
// all): what happened, that nothing is lost, and the two ways on. Read by the error boundaries,
// which are client components.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const pageError = defineCatalogue('pageError', {
  en: {
    title: 'This page did not load',
    text: 'We could not reach our servers just now. Nothing you saved is lost; please try again in a moment.',
    reference: 'Reference: {digest}',
    retry: 'Try again',
    retrying: 'Trying again…',
    home: 'Go to the homepage',
  },
  hi: {
    title: 'यह पेज लोड नहीं हुआ',
    text: 'हम अभी अपने सर्वर तक नहीं पहुँच सके। आपका सहेजा हुआ कुछ भी नहीं खोया है; कृपया थोड़ी देर में फिर कोशिश करें।',
    reference: 'संदर्भ: {digest}',
    retry: 'फिर कोशिश करें',
    retrying: 'फिर कोशिश हो रही है…',
    home: 'होमपेज पर जाएँ',
  },
  kn: {
    title: 'ಈ ಪುಟ ಲೋಡ್ ಆಗಲಿಲ್ಲ',
    text: 'ಈಗ ನಮ್ಮ ಸರ್ವರ್‌ಗಳನ್ನು ತಲುಪಲು ಆಗಲಿಲ್ಲ. ನೀವು ಉಳಿಸಿದ ಯಾವುದೂ ಕಳೆದುಹೋಗಿಲ್ಲ; ದಯವಿಟ್ಟು ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    reference: 'ಉಲ್ಲೇಖ: {digest}',
    retry: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
    retrying: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲಾಗುತ್ತಿದೆ…',
    home: 'ಮುಖಪುಟಕ್ಕೆ ಹೋಗಿ',
  },
});
