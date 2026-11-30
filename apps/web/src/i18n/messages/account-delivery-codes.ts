// The buyer's delivery codes on a supplier's own delivery (docs/design/own-delivery.md §6, FG-14):
// the six digits the buyer's site gives the driver, per delivery, and asking a new one. Hindi and
// Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountDeliveryCodes = defineCatalogue('accountDeliveryCodes', {
  en: {
    title: 'Delivery code',
    lede: 'The seller delivers this order with its own vehicle. Give this code to the driver when the goods reach your site, and only then.',
    required: 'This order is not handed over without the code.',
    whole: 'For the whole order',
    part: 'For part {seq}',
    locked: 'Too many wrong codes were entered. Ask for a new one before the driver tries again.',
    confirmed: 'Handed over against this code.',
    renew: 'Ask for a new code',
    renewed: 'A new code is shown. The old one no longer works.',
    limit: 'No new codes are left for this delivery; contact support.',
    failed: 'The code could not be changed just now. Try again.',
  },
  hi: {
    title: 'डिलीवरी कोड',
    lede: 'विक्रेता यह ऑर्डर अपने वाहन से पहुँचाता है। सामान आपकी साइट पर पहुँचने पर ही यह कोड ड्राइवर को दें।',
    required: 'यह ऑर्डर कोड के बिना नहीं सौंपा जाता।',
    whole: 'पूरे ऑर्डर के लिए',
    part: 'भाग {seq} के लिए',
    locked: 'बहुत बार गलत कोड डाला गया। ड्राइवर के फिर से कोशिश करने से पहले नया कोड माँगें।',
    confirmed: 'इस कोड पर सौंपा गया।',
    renew: 'नया कोड माँगें',
    renewed: 'नया कोड दिखाया गया है। पुराना कोड अब काम नहीं करता।',
    limit: 'इस डिलीवरी के लिए कोई नया कोड नहीं बचा; सहायता से संपर्क करें।',
    failed: 'कोड अभी नहीं बदला जा सका। फिर से कोशिश करें।',
  },
  kn: {
    title: 'ಡೆಲಿವರಿ ಕೋಡ್',
    lede: 'ಮಾರಾಟಗಾರರು ಈ ಆರ್ಡರ್ ಅನ್ನು ತಮ್ಮದೇ ವಾಹನದಲ್ಲಿ ತಲುಪಿಸುತ್ತಾರೆ. ಸರಕು ನಿಮ್ಮ ಸೈಟ್ ತಲುಪಿದಾಗ ಮಾತ್ರ ಈ ಕೋಡ್ ಅನ್ನು ಚಾಲಕರಿಗೆ ನೀಡಿ.',
    required: 'ಈ ಆರ್ಡರ್ ಅನ್ನು ಕೋಡ್ ಇಲ್ಲದೆ ಹಸ್ತಾಂತರಿಸಲಾಗುವುದಿಲ್ಲ.',
    whole: 'ಸಂಪೂರ್ಣ ಆರ್ಡರ್‌ಗೆ',
    part: 'ಭಾಗ {seq} ಕ್ಕೆ',
    locked: 'ಹಲವು ಬಾರಿ ತಪ್ಪು ಕೋಡ್ ನಮೂದಿಸಲಾಗಿದೆ. ಚಾಲಕರು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸುವ ಮೊದಲು ಹೊಸ ಕೋಡ್ ಕೇಳಿ.',
    confirmed: 'ಈ ಕೋಡ್ ವಿರುದ್ಧ ಹಸ್ತಾಂತರಿಸಲಾಗಿದೆ.',
    renew: 'ಹೊಸ ಕೋಡ್ ಕೇಳಿ',
    renewed: 'ಹೊಸ ಕೋಡ್ ತೋರಿಸಲಾಗಿದೆ. ಹಳೆಯದು ಇನ್ನು ಕೆಲಸ ಮಾಡುವುದಿಲ್ಲ.',
    limit: 'ಈ ಡೆಲಿವರಿಗೆ ಹೊಸ ಕೋಡ್‌ಗಳು ಉಳಿದಿಲ್ಲ; ಬೆಂಬಲವನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    failed: 'ಕೋಡ್ ಅನ್ನು ಈಗ ಬದಲಾಯಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
