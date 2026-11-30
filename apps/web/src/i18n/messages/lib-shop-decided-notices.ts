// What a client board's page says to the client after an answer (lib/storefront/client-boards.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopDecidedNotices = defineCatalogue('libShopDecidedNotices', {
  en: {
    saved: 'Saved. Whoever sent you this board sees your answer.',
    comment: 'Keep your comment to {max} characters or fewer.',
    OWN_BOARD: 'This is your own board: your client answers here, not you.',
    NOT_VERIFIED: 'Sign in with the phone or email this board was sent to, to answer.',
    ITEM_NOT_ON_BOARD: 'That thing is no longer on the board.',
    IDENTITY_UNAVAILABLE: 'We could not check who you are just now; try again in a minute.',
    RATE_LIMITED: 'Too many answers at once; wait a minute and try again.',
    failed: 'We could not save your answer; try again.',
  },
  hi: {
    saved: 'सहेजा गया। जिसने आपको यह बोर्ड भेजा है, वह आपका जवाब देखता है।',
    comment: 'अपनी टिप्पणी {max} अक्षरों या उससे कम में रखें।',
    OWN_BOARD: 'यह आपका अपना बोर्ड है: यहाँ आपका क्लाइंट जवाब देता है, आप नहीं।',
    NOT_VERIFIED: 'जवाब देने के लिए उसी फ़ोन या ईमेल से साइन इन करें जिस पर यह बोर्ड भेजा गया था।',
    ITEM_NOT_ON_BOARD: 'वह चीज़ अब बोर्ड पर नहीं है।',
    IDENTITY_UNAVAILABLE: 'हम अभी नहीं जाँच सके कि आप कौन हैं; एक मिनट में फिर से कोशिश करें।',
    RATE_LIMITED: 'एक साथ बहुत सारे जवाब आए; एक मिनट रुकें और फिर से कोशिश करें।',
    failed: 'हम आपका जवाब सहेज नहीं सके; फिर से कोशिश करें।',
  },
  kn: {
    saved: 'ಉಳಿಸಲಾಗಿದೆ. ನಿಮಗೆ ಈ ಬೋರ್ಡ್ ಕಳುಹಿಸಿದವರು ನಿಮ್ಮ ಉತ್ತರವನ್ನು ನೋಡುತ್ತಾರೆ.',
    comment: 'ನಿಮ್ಮ ಟಿಪ್ಪಣಿಯನ್ನು {max} ಅಕ್ಷರಗಳು ಅಥವಾ ಕಡಿಮೆಯಲ್ಲಿ ಇಡಿ.',
    OWN_BOARD: 'ಇದು ನಿಮ್ಮದೇ ಬೋರ್ಡ್: ಇಲ್ಲಿ ನಿಮ್ಮ ಕ್ಲೈಂಟ್ ಉತ್ತರಿಸುತ್ತಾರೆ, ನೀವಲ್ಲ.',
    NOT_VERIFIED: 'ಉತ್ತರಿಸಲು, ಈ ಬೋರ್ಡ್ ಕಳುಹಿಸಿದ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ನಿಂದ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    ITEM_NOT_ON_BOARD: 'ಆ ವಸ್ತು ಇನ್ನು ಬೋರ್ಡ್‌ನಲ್ಲಿಲ್ಲ.',
    IDENTITY_UNAVAILABLE: 'ನೀವು ಯಾರು ಎಂದು ಈಗ ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ; ಒಂದು ನಿಮಿಷದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    RATE_LIMITED: 'ಒಮ್ಮೆಗೆ ಹಲವು ಉತ್ತರಗಳು; ಒಂದು ನಿಮಿಷ ಕಾದು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    failed: 'ನಿಮ್ಮ ಉತ್ತರ ಉಳಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
