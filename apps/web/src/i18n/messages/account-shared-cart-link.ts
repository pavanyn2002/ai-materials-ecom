// A shared cart's link (/c/…): the materials put together for the visitor, and a link that shows nothing.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountSharedCartLink = defineCatalogue('accountSharedCartLink', {
  en: {
    metaTitle: 'A cart shared with you',
    eyebrow: 'A cart shared with you',
    title: 'Materials for your job',
    lede: 'Someone put these together for you to approve. They are priced now for delivery to {where}; if you approve, they go into your own cart and you pay for them at checkout.',
    noteCaption: 'Their note to you',
    city: 'City',
    pincode: 'Deliver to PIN code',
    priceHere: 'Price for this place',
    goneTitle: 'This link is not available',
    goneBody:
      'A shared cart’s link works for {days} days, and whoever shared it can stop it sooner. Ask them for a new link, or find the materials yourself.',
    browse: 'Browse materials',
  },
  hi: {
    metaTitle: 'आपके साथ शेयर की गई कार्ट',
    eyebrow: 'आपके साथ शेयर की गई कार्ट',
    title: 'आपके काम के लिए सामान',
    lede: 'किसी ने ये चीज़ें आपकी मंज़ूरी के लिए जोड़ी हैं। इनकी कीमत अभी {where} पर डिलीवरी के हिसाब से है; अगर आप मंज़ूर करते हैं, तो ये आपकी अपनी कार्ट में चली जाती हैं और आप चेकआउट पर इनका भुगतान करते हैं।',
    noteCaption: 'आपके लिए उनका नोट',
    city: 'शहर',
    pincode: 'इस PIN कोड पर डिलीवर करें',
    priceHere: 'इस जगह के लिए कीमत देखें',
    goneTitle: 'यह लिंक उपलब्ध नहीं है',
    goneBody:
      'शेयर की गई कार्ट का लिंक {days} दिन तक चलता है, और शेयर करने वाला इसे पहले भी बंद कर सकता है। उनसे नया लिंक माँगें, या सामान खुद ढूँढें।',
    browse: 'सामान देखें',
  },
  kn: {
    metaTitle: 'ನಿಮ್ಮೊಂದಿಗೆ ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್',
    eyebrow: 'ನಿಮ್ಮೊಂದಿಗೆ ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್',
    title: 'ನಿಮ್ಮ ಕೆಲಸಕ್ಕೆ ಸಾಮಗ್ರಿಗಳು',
    lede: 'ಯಾರೋ ಇವುಗಳನ್ನು ನಿಮ್ಮ ಒಪ್ಪಿಗೆಗಾಗಿ ಒಟ್ಟುಗೂಡಿಸಿದ್ದಾರೆ. ಇವುಗಳ ಬೆಲೆ ಈಗ {where} ಗೆ ಡೆಲಿವರಿಗೆ ಲೆಕ್ಕ ಹಾಕಲಾಗಿದೆ; ನೀವು ಒಪ್ಪಿದರೆ, ಇವು ನಿಮ್ಮ ಸ್ವಂತ ಕಾರ್ಟ್‌ಗೆ ಹೋಗುತ್ತವೆ ಮತ್ತು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ನೀವು ಪಾವತಿಸುತ್ತೀರಿ.',
    noteCaption: 'ನಿಮಗೆ ಅವರ ಟಿಪ್ಪಣಿ',
    city: 'ನಗರ',
    pincode: 'ಈ PIN ಕೋಡ್‌ಗೆ ಡೆಲಿವರಿ',
    priceHere: 'ಈ ಸ್ಥಳಕ್ಕೆ ಬೆಲೆ ನೋಡಿ',
    goneTitle: 'ಈ ಲಿಂಕ್ ಲಭ್ಯವಿಲ್ಲ',
    goneBody:
      'ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ನ ಲಿಂಕ್ {days} ದಿನಗಳವರೆಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ, ಮತ್ತು ಹಂಚಿಕೊಂಡವರು ಅದನ್ನು ಮೊದಲೇ ನಿಲ್ಲಿಸಬಹುದು. ಹೊಸ ಲಿಂಕ್‌ಗಾಗಿ ಅವರನ್ನು ಕೇಳಿ, ಅಥವಾ ಸಾಮಗ್ರಿಗಳನ್ನು ನೀವೇ ಹುಡುಕಿ.',
    browse: 'ಸಾಮಗ್ರಿಗಳನ್ನು ನೋಡಿ',
  },
});
