// A client board's link (/b/…): what a designer chose for their client, and a link that shows nothing.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountClientBoardLink = defineCatalogue('accountClientBoardLink', {
  en: {
    metaTitle: 'A board for you',
    eyebrow: 'A board for you',
    lede: 'Whoever sent you this chose these for your project. Approve or reject each one, with a comment if you like; they see your answers.',
    ledePriced:
      'Whoever sent you this chose these for your project. Approve or reject each one, with a comment if you like; they see your answers. Prices are each, before GST, and may change until they buy.',
    gateTitle: 'To answer, sign in',
    gateBody:
      'We send a one-time code to the phone or email this board was sent to (it makes an account if you have none); you come back here.',
    gateButton: 'Sign in with the phone or email this board was sent to',
    otherTitle: 'Signed in with another phone or email',
    otherBody:
      'Only the person this board was sent to can answer. Sign in with the phone or email it was sent to.',
    signInAgain: 'Sign in again',
    expiry: 'This link works until {date}.',
    goneTitle: 'This link is not available',
    goneBody:
      'A board’s link works for 30 days, and whoever sent it can stop it sooner. Ask them for a new link.',
    browse: 'Browse materials',
  },
  hi: {
    metaTitle: 'आपके लिए एक बोर्ड',
    eyebrow: 'आपके लिए एक बोर्ड',
    lede: 'जिसने आपको यह भेजा, उसने ये चीज़ें आपके प्रोजेक्ट के लिए चुनी हैं। हर एक को मंज़ूर या नामंज़ूर करें, चाहें तो टिप्पणी के साथ; उन्हें आपके जवाब दिखते हैं।',
    ledePriced:
      'जिसने आपको यह भेजा, उसने ये चीज़ें आपके प्रोजेक्ट के लिए चुनी हैं। हर एक को मंज़ूर या नामंज़ूर करें, चाहें तो टिप्पणी के साथ; उन्हें आपके जवाब दिखते हैं। कीमतें प्रति नग हैं, GST से पहले, और उनके खरीदने तक बदल सकती हैं।',
    gateTitle: 'जवाब देने के लिए साइन इन करें',
    gateBody:
      'हम उसी फ़ोन या ईमेल पर एक बार का कोड भेजते हैं जिस पर यह बोर्ड भेजा गया था (अगर आपका अकाउंट नहीं है तो बन जाता है); फिर आप यहीं लौट आते हैं।',
    gateButton: 'उसी फ़ोन या ईमेल से साइन इन करें जिस पर यह बोर्ड भेजा गया था',
    otherTitle: 'किसी दूसरे फ़ोन या ईमेल से साइन इन है',
    otherBody:
      'सिर्फ़ वही व्यक्ति जवाब दे सकता है जिसे यह बोर्ड भेजा गया था। उसी फ़ोन या ईमेल से साइन इन करें जिस पर यह भेजा गया था।',
    signInAgain: 'फिर से साइन इन करें',
    expiry: 'यह लिंक {date} तक चलता है।',
    goneTitle: 'यह लिंक उपलब्ध नहीं है',
    goneBody:
      'बोर्ड का लिंक 30 दिन तक चलता है, और भेजने वाला इसे पहले भी बंद कर सकता है। उनसे नया लिंक माँगें।',
    browse: 'सामान देखें',
  },
  kn: {
    metaTitle: 'ನಿಮಗಾಗಿ ಒಂದು ಬೋರ್ಡ್',
    eyebrow: 'ನಿಮಗಾಗಿ ಒಂದು ಬೋರ್ಡ್',
    lede: 'ಇದನ್ನು ನಿಮಗೆ ಕಳುಹಿಸಿದವರು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಾಗಿ ಇವುಗಳನ್ನು ಆರಿಸಿದ್ದಾರೆ. ಪ್ರತಿಯೊಂದನ್ನೂ ಒಪ್ಪಿ ಅಥವಾ ತಿರಸ್ಕರಿಸಿ, ಬೇಕಿದ್ದರೆ ಟಿಪ್ಪಣಿಯೊಂದಿಗೆ; ಅವರಿಗೆ ನಿಮ್ಮ ಉತ್ತರಗಳು ಕಾಣುತ್ತವೆ.',
    ledePriced:
      'ಇದನ್ನು ನಿಮಗೆ ಕಳುಹಿಸಿದವರು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಾಗಿ ಇವುಗಳನ್ನು ಆರಿಸಿದ್ದಾರೆ. ಪ್ರತಿಯೊಂದನ್ನೂ ಒಪ್ಪಿ ಅಥವಾ ತಿರಸ್ಕರಿಸಿ, ಬೇಕಿದ್ದರೆ ಟಿಪ್ಪಣಿಯೊಂದಿಗೆ; ಅವರಿಗೆ ನಿಮ್ಮ ಉತ್ತರಗಳು ಕಾಣುತ್ತವೆ. ಬೆಲೆಗಳು ಪ್ರತಿ ಒಂದಕ್ಕೆ, GST ಮೊದಲು, ಮತ್ತು ಅವರು ಖರೀದಿಸುವವರೆಗೆ ಬದಲಾಗಬಹುದು.',
    gateTitle: 'ಉತ್ತರಿಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ',
    gateBody:
      'ಈ ಬೋರ್ಡ್ ಕಳುಹಿಸಿದ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ಗೆ ನಾವು ಒಂದು ಬಾರಿಯ ಕೋಡ್ ಕಳುಹಿಸುತ್ತೇವೆ (ನಿಮಗೆ ಖಾತೆ ಇಲ್ಲದಿದ್ದರೆ ಅದು ಒಂದನ್ನು ತೆರೆಯುತ್ತದೆ); ನೀವು ಇಲ್ಲಿಗೆ ಹಿಂತಿರುಗುತ್ತೀರಿ.',
    gateButton: 'ಈ ಬೋರ್ಡ್ ಕಳುಹಿಸಿದ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ನೊಂದಿಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ',
    otherTitle: 'ಬೇರೆ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ನೊಂದಿಗೆ ಸೈನ್ ಇನ್ ಆಗಿದೆ',
    otherBody:
      'ಈ ಬೋರ್ಡ್ ಯಾರಿಗೆ ಕಳುಹಿಸಲಾಗಿದೆಯೋ ಅವರು ಮಾತ್ರ ಉತ್ತರಿಸಬಹುದು. ಅದನ್ನು ಕಳುಹಿಸಿದ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ನೊಂದಿಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    signInAgain: 'ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ',
    expiry: 'ಈ ಲಿಂಕ್ {date} ರವರೆಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ.',
    goneTitle: 'ಈ ಲಿಂಕ್ ಲಭ್ಯವಿಲ್ಲ',
    goneBody:
      'ಬೋರ್ಡ್‌ನ ಲಿಂಕ್ 30 ದಿನಗಳವರೆಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ, ಮತ್ತು ಕಳುಹಿಸಿದವರು ಅದನ್ನು ಮೊದಲೇ ನಿಲ್ಲಿಸಬಹುದು. ಹೊಸ ಲಿಂಕ್‌ಗಾಗಿ ಅವರನ್ನು ಕೇಳಿ.',
    browse: 'ಸಾಮಗ್ರಿಗಳನ್ನು ನೋಡಿ',
  },
});
