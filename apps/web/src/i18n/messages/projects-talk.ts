// Talking about the project (components/account/project-talk): the thread, the timeline, booking
// a consultation and cancelling.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsTalk = defineCatalogue('projectsTalk', {
  en: {
    you: 'You',
    yourContractor: 'Your contractor',
    ourTeam: 'Our team',
    messagesTitle: 'Messages',
    messagesUnavailable: 'Messages are unavailable for a moment; refresh to try again.',
    messagesEmpty: 'Ask your contractor or our team anything here. Everyone sees the same thread.',
    yourMessage: 'Your message',
    send: 'Send',
    timelineTitle: 'What happened',
    consultTitle: 'Talk to a designer',
    noSlots: 'No video consultation slots in the next week; call us.',
    callLength: 'A 30-minute video call',
    bookCall: 'Book the call',
    cancelSummary: 'Cancel this project',
    cancelNote:
      'Money held for milestones not yet paid out is refunded to the way you paid. Money already released to the contractor is not.',
    cancelWhy: 'Why are you cancelling?',
    cancelButton: 'Cancel the project',
  },
  hi: {
    you: 'आप',
    yourContractor: 'आपका ठेकेदार',
    ourTeam: 'हमारी टीम',
    messagesTitle: 'संदेश',
    messagesUnavailable:
      'संदेश थोड़ी देर के लिए उपलब्ध नहीं हैं; फिर से कोशिश करने के लिए पेज रीफ़्रेश करें।',
    messagesEmpty: 'अपने ठेकेदार या हमारी टीम से यहाँ कुछ भी पूछें। सभी एक ही बातचीत देखते हैं।',
    yourMessage: 'आपका संदेश',
    send: 'भेजें',
    timelineTitle: 'क्या-क्या हुआ',
    consultTitle: 'डिज़ाइनर से बात करें',
    noSlots: 'अगले हफ़्ते वीडियो परामर्श का कोई समय खाली नहीं है; हमें कॉल करें।',
    callLength: '30 मिनट की वीडियो कॉल',
    bookCall: 'कॉल बुक करें',
    cancelSummary: 'यह प्रोजेक्ट रद्द करें',
    cancelNote:
      'जिन माइलस्टोन का भुगतान अभी ठेकेदार को नहीं हुआ है, उनके लिए रोका गया पैसा उसी तरीके से वापस किया जाता है जिससे आपने भुगतान किया था। ठेकेदार को पहले ही जारी किया गया पैसा वापस नहीं होता।',
    cancelWhy: 'आप रद्द क्यों कर रहे हैं?',
    cancelButton: 'प्रोजेक्ट रद्द करें',
  },
  kn: {
    you: 'ನೀವು',
    yourContractor: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು',
    ourTeam: 'ನಮ್ಮ ತಂಡ',
    messagesTitle: 'ಸಂದೇಶಗಳು',
    messagesUnavailable: 'ಸಂದೇಶಗಳು ಸ್ವಲ್ಪ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    messagesEmpty:
      'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಅಥವಾ ನಮ್ಮ ತಂಡವನ್ನು ಇಲ್ಲಿ ಏನು ಬೇಕಾದರೂ ಕೇಳಿ. ಎಲ್ಲರೂ ಒಂದೇ ಸಂಭಾಷಣೆಯನ್ನು ನೋಡುತ್ತಾರೆ.',
    yourMessage: 'ನಿಮ್ಮ ಸಂದೇಶ',
    send: 'ಕಳುಹಿಸಿ',
    timelineTitle: 'ಏನೇನು ನಡೆಯಿತು',
    consultTitle: 'ವಿನ್ಯಾಸಕರೊಂದಿಗೆ ಮಾತನಾಡಿ',
    noSlots: 'ಮುಂದಿನ ವಾರ ವೀಡಿಯೊ ಸಮಾಲೋಚನೆಗೆ ಯಾವುದೇ ಸಮಯ ಖಾಲಿ ಇಲ್ಲ; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    callLength: '30 ನಿಮಿಷಗಳ ವೀಡಿಯೊ ಕರೆ',
    bookCall: 'ಕರೆಯನ್ನು ಬುಕ್ ಮಾಡಿ',
    cancelSummary: 'ಈ ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದುಮಾಡಿ',
    cancelNote:
      'ಇನ್ನೂ ಪಾವತಿಯಾಗದ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗಳಿಗಾಗಿ ತಡೆಹಿಡಿದ ಹಣವನ್ನು ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ಮರುಪಾವತಿಸಲಾಗುತ್ತದೆ. ಗುತ್ತಿಗೆದಾರರಿಗೆ ಈಗಾಗಲೇ ಬಿಡುಗಡೆ ಮಾಡಿದ ಹಣ ಮರುಪಾವತಿಯಾಗುವುದಿಲ್ಲ.',
    cancelWhy: 'ನೀವು ಏಕೆ ರದ್ದುಮಾಡುತ್ತಿದ್ದೀರಿ?',
    cancelButton: 'ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದುಮಾಡಿ',
  },
});
