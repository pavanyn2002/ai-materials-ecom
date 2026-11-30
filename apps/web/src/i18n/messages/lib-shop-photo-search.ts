// Search by photo in words (lib/storefront/photo-search.ts): why there are no results, and how many.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopPhotoSearch = defineCatalogue('libShopPhotoSearch', {
  en: {
    unreadable: 'We could not read that photo. Try another one: a JPEG, PNG or WebP.',
    too_large: 'That photo is too large. Try a smaller one.',
    busy: 'Too many photo searches just now. Wait a minute and try again.',
    unavailable: 'Search by photo is unavailable just now. Try again shortly, or search by words.',
    failed: 'The photo did not send. Check your connection and try again.',
    nothing: 'Nothing like your photo matches these filters.',
    mostLike:
      'The {n, plural, one {# product} other {# products}} most like your photo, of {total}.',
    allLike: '{n, plural, one {# product} other {# products}} like your photo.',
  },
  hi: {
    unreadable: 'हम वह फ़ोटो नहीं पढ़ सके। कोई दूसरी आज़माएँ: JPEG, PNG या WebP।',
    too_large: 'वह फ़ोटो बहुत बड़ी है। कोई छोटी फ़ोटो आज़माएँ।',
    busy: 'अभी बहुत सारी फ़ोटो खोजें हो रही हैं। एक मिनट रुकें और फिर से कोशिश करें।',
    unavailable:
      'फ़ोटो से खोज अभी उपलब्ध नहीं है। थोड़ी देर में फिर से कोशिश करें, या शब्दों से खोजें।',
    failed: 'फ़ोटो नहीं भेजी जा सकी। अपना कनेक्शन जाँचें और फिर से कोशिश करें।',
    nothing: 'इन फ़िल्टरों में आपकी फ़ोटो जैसा कुछ नहीं मिला।',
    mostLike:
      '{total} में से आपकी फ़ोटो से सबसे ज़्यादा मिलते {n, plural, one {# उत्पाद} other {# उत्पाद}}।',
    allLike: 'आपकी फ़ोटो जैसे {n, plural, one {# उत्पाद} other {# उत्पाद}}।',
  },
  kn: {
    unreadable: 'ಆ ಫೋಟೋವನ್ನು ಓದಲು ಆಗಲಿಲ್ಲ. ಬೇರೊಂದನ್ನು ಪ್ರಯತ್ನಿಸಿ: JPEG, PNG ಅಥವಾ WebP.',
    too_large: 'ಆ ಫೋಟೋ ತುಂಬಾ ದೊಡ್ಡದಾಗಿದೆ. ಚಿಕ್ಕದನ್ನು ಪ್ರಯತ್ನಿಸಿ.',
    busy: 'ಈಗ ಹಲವು ಫೋಟೋ ಹುಡುಕಾಟಗಳು ನಡೆಯುತ್ತಿವೆ. ಒಂದು ನಿಮಿಷ ಕಾದು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    unavailable:
      'ಫೋಟೋ ಮೂಲಕ ಹುಡುಕಾಟ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ಸ್ವಲ್ಪ ಸಮಯದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಪದಗಳಿಂದ ಹುಡುಕಿ.',
    failed: 'ಫೋಟೋ ಕಳುಹಿಸಲಾಗಲಿಲ್ಲ. ನಿಮ್ಮ ಸಂಪರ್ಕ ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    nothing: 'ಈ ಫಿಲ್ಟರ್‌ಗಳಲ್ಲಿ ನಿಮ್ಮ ಫೋಟೋದಂತಹದು ಯಾವುದೂ ಇಲ್ಲ.',
    mostLike:
      '{total} ರಲ್ಲಿ ನಿಮ್ಮ ಫೋಟೋಗೆ ಅತಿ ಹೆಚ್ಚು ಹೋಲುವ {n, plural, one {# ಉತ್ಪನ್ನ} other {# ಉತ್ಪನ್ನಗಳು}}.',
    allLike: 'ನಿಮ್ಮ ಫೋಟೋದಂತಹ {n, plural, one {# ಉತ್ಪನ್ನ} other {# ಉತ್ಪನ್ನಗಳು}}.',
  },
});
