// Invitations to join a household's or a trade buyer's business, answered by the invitee.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountInvitations = defineCatalogue('accountInvitations', {
  en: {
    title: 'Invitations to join a business',
    lede: 'You were asked to join these. Accept to buy and track orders for the business; decline one you do not expect.',
    meta: 'As {role} · answer by {date}',
    roleOwner: 'owner',
    roleMember: 'member',
    accept: 'Accept',
    decline: 'Decline',
  },
  hi: {
    title: 'किसी व्यवसाय से जुड़ने के निमंत्रण',
    lede: 'आपको इनसे जुड़ने के लिए कहा गया है। व्यवसाय के लिए खरीदने और ऑर्डर देखने के लिए स्वीकार करें; जिसकी आपको उम्मीद नहीं थी उसे मना करें।',
    meta: '{role} के रूप में · {date} तक जवाब दें',
    roleOwner: 'मालिक',
    roleMember: 'सदस्य',
    accept: 'स्वीकार करें',
    decline: 'मना करें',
  },
  kn: {
    title: 'ವ್ಯವಹಾರಕ್ಕೆ ಸೇರುವ ಆಹ್ವಾನಗಳು',
    lede: 'ಇವುಗಳಿಗೆ ಸೇರಲು ನಿಮ್ಮನ್ನು ಕೇಳಲಾಗಿದೆ. ವ್ಯವಹಾರಕ್ಕಾಗಿ ಖರೀದಿಸಲು ಮತ್ತು ಆರ್ಡರ್‌ಗಳನ್ನು ನೋಡಲು ಸ್ವೀಕರಿಸಿ; ನೀವು ನಿರೀಕ್ಷಿಸದದ್ದನ್ನು ನಿರಾಕರಿಸಿ.',
    meta: '{role} ಆಗಿ · {date} ರೊಳಗೆ ಉತ್ತರಿಸಿ',
    roleOwner: 'ಮಾಲೀಕ',
    roleMember: 'ಸದಸ್ಯ',
    accept: 'ಸ್ವೀಕರಿಸಿ',
    decline: 'ನಿರಾಕರಿಸಿ',
  },
});
