// "Ask us to call": the lead form on every public page.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicLead = defineCatalogue('publicLead', {
  en: {
    stepCall: 'A call from our presales team {when}',
    stepVisit: 'A site visit to measure, so quotes are for the real work',
    stepQuotes: 'Checked vendors quote line by line; you pay one milestone at a time',
    title: 'Tell us about the room.',
    lede: 'Leave your number. We call, listen, and line up the inspection; you decide after.',
    askToCall: 'Ask us to call',
    orCall: 'Or call <link>{phone}</link>',
    received: 'Received',
    sendAnother: 'Send another',
    yourName: 'Your name',
    mobile: 'Mobile number',
    theWork: 'The work',
    notSure: 'Not sure yet',
    pincode: 'PIN code (optional)',
    anything: 'Anything we should know (optional)',
    website: 'Website',
    consent:
      '{brand} may call or WhatsApp me about this work. No marketing. See our <link>privacy notice</link>.',
  },
  hi: {
    stepCall: '{when} हमारी प्रीसेल्स टीम से कॉल',
    stepVisit: 'नाप लेने के लिए साइट विज़िट, ताकि कोटेशन असली काम के हों',
    stepQuotes: 'जाँचे-परखे वेंडर हर लाइन का दाम देते हैं; आप एक बार में एक चरण का भुगतान करते हैं',
    title: 'हमें कमरे के बारे में बताइए।',
    lede: 'अपना नंबर छोड़ें। हम कॉल करेंगे, आपकी बात सुनेंगे और जाँच तय करेंगे; फ़ैसला आप बाद में करें।',
    askToCall: 'हमें कॉल करने को कहें',
    orCall: 'या <link>{phone}</link> पर कॉल करें',
    received: 'मिल गया',
    sendAnother: 'एक और भेजें',
    yourName: 'आपका नाम',
    mobile: 'मोबाइल नंबर',
    theWork: 'काम',
    notSure: 'अभी पक्का नहीं',
    pincode: 'PIN कोड (वैकल्पिक)',
    anything: 'कुछ और जो हमें जानना चाहिए (वैकल्पिक)',
    website: 'वेबसाइट',
    consent:
      '{brand} इस काम के बारे में मुझे कॉल या WhatsApp कर सकता है। कोई मार्केटिंग नहीं। हमारी <link>गोपनीयता सूचना</link> देखें।',
  },
  kn: {
    stepCall: '{when} ನಮ್ಮ ಪ್ರೀಸೇಲ್ಸ್ ತಂಡದಿಂದ ಕರೆ',
    stepVisit: 'ಅಳತೆ ತೆಗೆದುಕೊಳ್ಳಲು ಸೈಟ್ ಭೇಟಿ, ಹಾಗಾಗಿ ಕೊಟೇಶನ್‌ಗಳು ನಿಜವಾದ ಕೆಲಸಕ್ಕೇ ಇರುತ್ತವೆ',
    stepQuotes:
      'ಪರಿಶೀಲಿಸಿದ ವೆಂಡರ್‌ಗಳು ಪ್ರತಿ ಸಾಲಿಗೂ ಬೆಲೆ ನೀಡುತ್ತಾರೆ; ನೀವು ಒಂದು ಬಾರಿಗೆ ಒಂದು ಹಂತಕ್ಕೆ ಪಾವತಿಸುತ್ತೀರಿ',
    title: 'ಕೋಣೆಯ ಬಗ್ಗೆ ನಮಗೆ ತಿಳಿಸಿ.',
    lede: 'ನಿಮ್ಮ ನಂಬರ್ ಬಿಡಿ. ನಾವು ಕರೆ ಮಾಡಿ, ನಿಮ್ಮ ಮಾತು ಕೇಳಿ, ಪರಿಶೀಲನೆ ಏರ್ಪಡಿಸುತ್ತೇವೆ; ನಂತರ ನೀವು ನಿರ್ಧರಿಸಿ.',
    askToCall: 'ನಮಗೆ ಕರೆ ಮಾಡಲು ಹೇಳಿ',
    orCall: 'ಅಥವಾ <link>{phone}</link> ಗೆ ಕರೆ ಮಾಡಿ',
    received: 'ಸ್ವೀಕರಿಸಲಾಗಿದೆ',
    sendAnother: 'ಇನ್ನೊಂದು ಕಳುಹಿಸಿ',
    yourName: 'ನಿಮ್ಮ ಹೆಸರು',
    mobile: 'ಮೊಬೈಲ್ ನಂಬರ್',
    theWork: 'ಕೆಲಸ',
    notSure: 'ಇನ್ನೂ ಖಚಿತವಿಲ್ಲ',
    pincode: 'PIN ಕೋಡ್ (ಐಚ್ಛಿಕ)',
    anything: 'ನಾವು ತಿಳಿಯಬೇಕಾದ ಏನಾದರೂ (ಐಚ್ಛಿಕ)',
    website: 'ವೆಬ್‌ಸೈಟ್',
    consent:
      '{brand} ಈ ಕೆಲಸದ ಬಗ್ಗೆ ನನಗೆ ಕರೆ ಅಥವಾ WhatsApp ಮಾಡಬಹುದು. ಯಾವುದೇ ಮಾರ್ಕೆಟಿಂಗ್ ಇಲ್ಲ. ನಮ್ಮ <link>ಗೌಪ್ಯತಾ ಸೂಚನೆ</link> ನೋಡಿ.',
  },
});
