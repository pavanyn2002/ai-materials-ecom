// Notification preferences in words (lib/account/notifications.ts): kinds, channels, quiet hours.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountNotifications = defineCatalogue('libAccountNotifications', {
  en: {
    'title.transactional': 'Orders, payments and work',
    'hint.transactional':
      'Keep at least one. If none of yours suits a message, it comes the usual way.',
    'title.lifecycle': 'Reminders and rewards',
    'hint.lifecycle': 'Waits for the morning at night.',
    'title.marketing': 'Offers and news',
    'hint.marketing': 'Only with your agreement.',
    'channel.email': 'Email',
    'channel.sms': 'SMS',
    'channel.whatsapp': 'WhatsApp',
    'channel.push': 'Browser',
    quietHours: '{start} to {end} {zone}',
  },
  hi: {
    'title.transactional': 'ऑर्डर, भुगतान और काम',
    'hint.transactional':
      'कम से कम एक रखें। अगर आपका कोई भी तरीका किसी संदेश के लिए ठीक न हो, तो वह सामान्य तरीके से आता है।',
    'title.lifecycle': 'रिमाइंडर और इनाम',
    'hint.lifecycle': 'रात में आने वाले संदेश सुबह तक रुकते हैं।',
    'title.marketing': 'ऑफ़र और खबरें',
    'hint.marketing': 'सिर्फ़ आपकी सहमति से।',
    'channel.email': 'ईमेल',
    'channel.sms': 'SMS',
    'channel.whatsapp': 'WhatsApp',
    'channel.push': 'ब्राउज़र',
    quietHours: '{start} से {end} तक, {zone}',
  },
  kn: {
    'title.transactional': 'ಆರ್ಡರ್‌ಗಳು, ಪಾವತಿಗಳು ಮತ್ತು ಕೆಲಸ',
    'hint.transactional':
      'ಕನಿಷ್ಠ ಒಂದನ್ನು ಇಟ್ಟುಕೊಳ್ಳಿ. ನಿಮ್ಮ ಯಾವುದೇ ಆಯ್ಕೆ ಒಂದು ಸಂದೇಶಕ್ಕೆ ಹೊಂದದಿದ್ದರೆ, ಅದು ಎಂದಿನಂತೆ ಬರುತ್ತದೆ.',
    'title.lifecycle': 'ಜ್ಞಾಪನೆಗಳು ಮತ್ತು ಬಹುಮಾನಗಳು',
    'hint.lifecycle': 'ರಾತ್ರಿ ಬರುವ ಸಂದೇಶಗಳು ಬೆಳಗಿನವರೆಗೆ ಕಾಯುತ್ತವೆ.',
    'title.marketing': 'ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿಗಳು',
    'hint.marketing': 'ನಿಮ್ಮ ಒಪ್ಪಿಗೆ ಇದ್ದರೆ ಮಾತ್ರ.',
    'channel.email': 'ಇಮೇಲ್',
    'channel.sms': 'SMS',
    'channel.whatsapp': 'WhatsApp',
    'channel.push': 'ಬ್ರೌಸರ್',
    quietHours: '{start} ರಿಂದ {end} ವರೆಗೆ, {zone}',
  },
});
