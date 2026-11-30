// The customer's notifications page: this device, every device, and the choices per kind and channel.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountNotifications = defineCatalogue('accountNotifications', {
  en: {
    metaTitle: 'Notifications',
    title: 'Notifications',
    thisDevice: 'This device',
    devicesUnread: 'Your devices could not be read; try again.',
    alwaysTitle: 'What always comes',
    alwaysBody:
      'Sign-in codes and security alerts come on every channel, at any hour. Messages about money come at once too. Reminders, rewards and offers due between {hours} wait until {end}.',
    choicesLabel: 'Your choices',
    messages: 'Messages',
    boxLabel: '{kind} by {channel}',
    consentFirst:
      'To choose channels for offers and news, first agree to them on <link>your privacy page</link>.',
    save: 'Save',
  },
  hi: {
    metaTitle: 'सूचनाएँ',
    title: 'सूचनाएँ',
    thisDevice: 'यह डिवाइस',
    devicesUnread: 'आपके डिवाइस पढ़े नहीं जा सके; फिर से कोशिश करें।',
    alwaysTitle: 'जो हमेशा आता है',
    alwaysBody:
      'साइन-इन कोड और सुरक्षा अलर्ट हर चैनल पर, किसी भी समय आते हैं। पैसों से जुड़े संदेश भी तुरंत आते हैं। {hours} के बीच आने वाले रिमाइंडर, रिवॉर्ड और ऑफ़र {end} तक रुके रहते हैं।',
    choicesLabel: 'आपकी पसंद',
    messages: 'संदेश',
    boxLabel: '{channel} से {kind}',
    consentFirst:
      'ऑफ़र और खबरों के लिए चैनल चुनने से पहले <link>अपने निजता पेज</link> पर उनके लिए सहमति दें।',
    save: 'सेव करें',
  },
  kn: {
    metaTitle: 'ಸೂಚನೆಗಳು',
    title: 'ಸೂಚನೆಗಳು',
    thisDevice: 'ಈ ಸಾಧನ',
    devicesUnread: 'ನಿಮ್ಮ ಸಾಧನಗಳನ್ನು ಓದಲಾಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    alwaysTitle: 'ಯಾವಾಗಲೂ ಬರುವುದು',
    alwaysBody:
      'ಸೈನ್-ಇನ್ ಕೋಡ್‌ಗಳು ಮತ್ತು ಭದ್ರತಾ ಎಚ್ಚರಿಕೆಗಳು ಪ್ರತಿ ಚಾನೆಲ್‌ನಲ್ಲಿ, ಯಾವ ಹೊತ್ತಿನಲ್ಲಾದರೂ ಬರುತ್ತವೆ. ಹಣದ ಕುರಿತ ಸಂದೇಶಗಳೂ ತಕ್ಷಣ ಬರುತ್ತವೆ. {hours} ನಡುವೆ ಬರಬೇಕಿದ್ದ ಜ್ಞಾಪನೆಗಳು, ಬಹುಮಾನಗಳು ಮತ್ತು ಆಫರ್‌ಗಳು {end} ರವರೆಗೆ ಕಾಯುತ್ತವೆ.',
    choicesLabel: 'ನಿಮ್ಮ ಆಯ್ಕೆಗಳು',
    messages: 'ಸಂದೇಶಗಳು',
    boxLabel: '{channel} ಮೂಲಕ {kind}',
    consentFirst:
      'ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿಗಳಿಗೆ ಚಾನೆಲ್ ಆರಿಸುವ ಮೊದಲು <link>ನಿಮ್ಮ ಗೌಪ್ಯತೆ ಪುಟದಲ್ಲಿ</link> ಅವುಗಳಿಗೆ ಒಪ್ಪಿಗೆ ನೀಡಿ.',
    save: 'ಉಳಿಸಿ',
  },
});
