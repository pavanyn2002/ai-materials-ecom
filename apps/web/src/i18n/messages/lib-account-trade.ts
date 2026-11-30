// Trade accounts in words (lib/account/trade.ts): the form's choices, the standing, the buyer.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountTrade = defineCatalogue('libAccountTrade', {
  en: {
    'profession.interior_designer': 'Interior designer',
    'profession.architect': 'Architect',
    'profession.contractor': 'Contractor',
    'profession.other': 'Another trade',
    'type.proprietorship': 'Sole proprietor',
    'type.partnership': 'Partnership firm',
    'type.llp': 'Limited liability partnership',
    'type.private_limited': 'Private limited company',
    'type.public_limited': 'Public limited company',
    draftTitle: 'Send your application',
    draftReturned: 'We sent it back: {note} Fix it below and send it again.',
    draftSaved: 'Your details are saved. Send them, and we check them within two working days.',
    reviewTitle: 'We are checking your business',
    reviewDetail: 'PAN and GST are checked at the source; we decide within two working days.',
    verifiedTier: 'Verified, on the {tier} tier',
    verified: 'Verified',
    verifiedTierDetail:
      'Choose your business in the cart: its lines are priced at your tier and invoiced to it.',
    verifiedDetail:
      'Choose your business in the cart and its invoices name it. We set your tier once we see your first orders.',
    rejectedTitle: 'Not approved',
    rejectedDetail: 'Write to us if you think this is wrong.',
    suspendedTitle: 'Suspended',
    suspendedNote: '{note} Until then you buy at list prices.',
    suspendedDetail: 'Write to us. Until then you buy at list prices.',
    'notice.not_a_member':
      'You are no longer a member of the business you chose, so the cart is at list prices. Choose again below.',
    'notice.not_verified':
      'The business you chose is not verified now, so the cart is at list prices. Buy for yourself, or write to us.',
    buyerGstin: 'GSTIN {gstin}',
    buyerNotGst: 'not GST-registered',
    buyerTier: '{tier} tier',
    buyerListPrices: 'list prices',
    discount: 'Trade price, {percent}% off',
  },
  hi: {
    'profession.interior_designer': 'इंटीरियर डिज़ाइनर',
    'profession.architect': 'आर्किटेक्ट',
    'profession.contractor': 'ठेकेदार',
    'profession.other': 'कोई और व्यवसाय',
    'type.proprietorship': 'एकल स्वामित्व',
    'type.partnership': 'साझेदारी फ़र्म',
    'type.llp': 'सीमित देयता भागीदारी (LLP)',
    'type.private_limited': 'प्राइवेट लिमिटेड कंपनी',
    'type.public_limited': 'पब्लिक लिमिटेड कंपनी',
    draftTitle: 'अपना आवेदन भेजें',
    draftReturned: 'हमने इसे वापस भेजा है: {note} नीचे इसे ठीक करें और फिर से भेजें।',
    draftSaved: 'आपका विवरण सेव हो गया है। इसे भेजें, हम दो कामकाजी दिनों में इसकी जाँच करते हैं।',
    reviewTitle: 'हम आपके व्यवसाय की जाँच कर रहे हैं',
    reviewDetail:
      'PAN और GST की जाँच सीधे स्रोत पर होती है; हम दो कामकाजी दिनों में फ़ैसला करते हैं।',
    verifiedTier: 'सत्यापित, {tier} टियर पर',
    verified: 'सत्यापित',
    verifiedTierDetail:
      'कार्ट में अपना व्यवसाय चुनें: इसकी चीज़ों की कीमत आपके टियर पर लगेगी और बिल इसी के नाम बनेगा।',
    verifiedDetail:
      'कार्ट में अपना व्यवसाय चुनें, बिल पर उसका नाम होगा। आपके पहले ऑर्डर देखने के बाद हम आपका टियर तय करेंगे।',
    rejectedTitle: 'मंज़ूर नहीं हुआ',
    rejectedDetail: 'अगर आपको यह गलत लगता है तो हमें लिखें।',
    suspendedTitle: 'निलंबित',
    suspendedNote: '{note} तब तक आप सूची कीमतों पर खरीदेंगे।',
    suspendedDetail: 'हमें लिखें। तब तक आप सूची कीमतों पर खरीदेंगे।',
    'notice.not_a_member':
      'आप अब उस व्यवसाय के सदस्य नहीं हैं जिसे आपने चुना था, इसलिए कार्ट सूची कीमतों पर है। नीचे फिर से चुनें।',
    'notice.not_verified':
      'आपका चुना हुआ व्यवसाय अभी सत्यापित नहीं है, इसलिए कार्ट सूची कीमतों पर है। अपने लिए खरीदें, या हमें लिखें।',
    buyerGstin: 'GSTIN {gstin}',
    buyerNotGst: 'GST में पंजीकृत नहीं',
    buyerTier: '{tier} टियर',
    buyerListPrices: 'सूची कीमतें',
    discount: 'ट्रेड कीमत, {percent}% छूट',
  },
  kn: {
    'profession.interior_designer': 'ಇಂಟೀರಿಯರ್ ಡಿಸೈನರ್',
    'profession.architect': 'ಆರ್ಕಿಟೆಕ್ಟ್',
    'profession.contractor': 'ಗುತ್ತಿಗೆದಾರ',
    'profession.other': 'ಬೇರೆ ವೃತ್ತಿ',
    'type.proprietorship': 'ಏಕಮಾಲೀಕತ್ವ',
    'type.partnership': 'ಪಾಲುದಾರಿಕೆ ಸಂಸ್ಥೆ',
    'type.llp': 'ಸೀಮಿತ ಹೊಣೆಗಾರಿಕೆ ಪಾಲುದಾರಿಕೆ (LLP)',
    'type.private_limited': 'ಪ್ರೈವೇಟ್ ಲಿಮಿಟೆಡ್ ಕಂಪನಿ',
    'type.public_limited': 'ಪಬ್ಲಿಕ್ ಲಿಮಿಟೆಡ್ ಕಂಪನಿ',
    draftTitle: 'ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ಕಳುಹಿಸಿ',
    draftReturned: 'ನಾವು ಇದನ್ನು ಹಿಂದಕ್ಕೆ ಕಳುಹಿಸಿದ್ದೇವೆ: {note} ಕೆಳಗೆ ಸರಿಪಡಿಸಿ ಮತ್ತೆ ಕಳುಹಿಸಿ.',
    draftSaved:
      'ನಿಮ್ಮ ವಿವರಗಳನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಅವುಗಳನ್ನು ಕಳುಹಿಸಿ, ನಾವು ಎರಡು ಕೆಲಸದ ದಿನಗಳೊಳಗೆ ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    reviewTitle: 'ನಾವು ನಿಮ್ಮ ವ್ಯವಹಾರವನ್ನು ಪರಿಶೀಲಿಸುತ್ತಿದ್ದೇವೆ',
    reviewDetail:
      'PAN ಮತ್ತು GST ಅನ್ನು ಮೂಲದಲ್ಲೇ ಪರಿಶೀಲಿಸಲಾಗುತ್ತದೆ; ನಾವು ಎರಡು ಕೆಲಸದ ದಿನಗಳೊಳಗೆ ನಿರ್ಧರಿಸುತ್ತೇವೆ.',
    verifiedTier: 'ಪರಿಶೀಲಿಸಲಾಗಿದೆ, {tier} ಶ್ರೇಣಿಯಲ್ಲಿ',
    verified: 'ಪರಿಶೀಲಿಸಲಾಗಿದೆ',
    verifiedTierDetail:
      'ಕಾರ್ಟ್‌ನಲ್ಲಿ ನಿಮ್ಮ ವ್ಯವಹಾರವನ್ನು ಆರಿಸಿ: ಅದರ ವಸ್ತುಗಳಿಗೆ ನಿಮ್ಮ ಶ್ರೇಣಿಯ ಬೆಲೆ ಅನ್ವಯಿಸುತ್ತದೆ ಮತ್ತು ಅದರ ಹೆಸರಿಗೆ ಇನ್‌ವಾಯ್ಸ್ ಆಗುತ್ತದೆ.',
    verifiedDetail:
      'ಕಾರ್ಟ್‌ನಲ್ಲಿ ನಿಮ್ಮ ವ್ಯವಹಾರವನ್ನು ಆರಿಸಿ, ಇನ್‌ವಾಯ್ಸ್‌ಗಳಲ್ಲಿ ಅದರ ಹೆಸರು ಇರುತ್ತದೆ. ನಿಮ್ಮ ಮೊದಲ ಆರ್ಡರ್‌ಗಳನ್ನು ನೋಡಿದ ನಂತರ ನಾವು ನಿಮ್ಮ ಶ್ರೇಣಿಯನ್ನು ನಿಗದಿಪಡಿಸುತ್ತೇವೆ.',
    rejectedTitle: 'ಅನುಮೋದನೆ ಆಗಿಲ್ಲ',
    rejectedDetail: 'ಇದು ತಪ್ಪು ಎಂದು ನಿಮಗೆ ಅನಿಸಿದರೆ ನಮಗೆ ಬರೆಯಿರಿ.',
    suspendedTitle: 'ಅಮಾನತುಗೊಳಿಸಲಾಗಿದೆ',
    suspendedNote: '{note} ಅಲ್ಲಿಯವರೆಗೆ ನೀವು ಪಟ್ಟಿ ಬೆಲೆಯಲ್ಲಿ ಖರೀದಿಸುತ್ತೀರಿ.',
    suspendedDetail: 'ನಮಗೆ ಬರೆಯಿರಿ. ಅಲ್ಲಿಯವರೆಗೆ ನೀವು ಪಟ್ಟಿ ಬೆಲೆಯಲ್ಲಿ ಖರೀದಿಸುತ್ತೀರಿ.',
    'notice.not_a_member':
      'ನೀವು ಆರಿಸಿದ ವ್ಯವಹಾರದ ಸದಸ್ಯರಾಗಿ ನೀವು ಇನ್ನು ಇಲ್ಲ, ಹಾಗಾಗಿ ಕಾರ್ಟ್ ಪಟ್ಟಿ ಬೆಲೆಯಲ್ಲಿದೆ. ಕೆಳಗೆ ಮತ್ತೆ ಆರಿಸಿ.',
    'notice.not_verified':
      'ನೀವು ಆರಿಸಿದ ವ್ಯವಹಾರ ಈಗ ಪರಿಶೀಲಿತವಾಗಿಲ್ಲ, ಹಾಗಾಗಿ ಕಾರ್ಟ್ ಪಟ್ಟಿ ಬೆಲೆಯಲ್ಲಿದೆ. ನಿಮಗಾಗಿ ಖರೀದಿಸಿ, ಅಥವಾ ನಮಗೆ ಬರೆಯಿರಿ.',
    buyerGstin: 'GSTIN {gstin}',
    buyerNotGst: 'GST ನೋಂದಣಿ ಇಲ್ಲ',
    buyerTier: '{tier} ಶ್ರೇಣಿ',
    buyerListPrices: 'ಪಟ್ಟಿ ಬೆಲೆಗಳು',
    discount: 'ಟ್ರೇಡ್ ಬೆಲೆ, {percent}% ರಿಯಾಯಿತಿ',
  },
});
