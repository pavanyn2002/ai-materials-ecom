// Referrals in the customer area: Refer a friend, and the code, terms and list shared with the Trade page.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const tradeReferrals = defineCatalogue('tradeReferrals', {
  en: {
    yourLink: 'Your link',
    copyLink: 'Copy the link',
    shareWhatsapp: 'Share on WhatsApp',
    howItWorks: 'How it works',
    businessesReferred: 'Businesses you referred',
    friendsReferred: 'Friends you referred',
    noBusinesses: 'No business has joined with your trade code yet.',
    noFriends: 'No one has joined with your code yet. Share your link to start.',
    claimTrade:
      'A business enters another trade account’s code within {days} days of applying. One code counts.',
    claimCustomer:
      'If a friend gave you a code, enter it within {days} days of joining. One code counts per person.',
    codeLabel: 'Referral code',
    useCode: 'Use this code',
    metaTitle: 'Refer a friend',
    eyebrow: 'Your account',
    title: 'Refer a friend',
    unavailable: 'Your referral code is unavailable for a moment; refresh to try again.',
    yourCode: 'Your code',
    noCoupons: 'No coupons to use yet. A reward shows here once your friend’s first order is kept.',
    referredQuestion: 'Were you referred?',
  },
  hi: {
    yourLink: 'आपका लिंक',
    copyLink: 'लिंक कॉपी करें',
    shareWhatsapp: 'WhatsApp पर शेयर करें',
    howItWorks: 'यह कैसे काम करता है',
    businessesReferred: 'आपके रेफ़र किए गए व्यवसाय',
    friendsReferred: 'आपके रेफ़र किए गए दोस्त',
    noBusinesses: 'अभी तक कोई व्यवसाय आपके ट्रेड कोड से नहीं जुड़ा है।',
    noFriends: 'अभी तक कोई आपके कोड से नहीं जुड़ा है। शुरू करने के लिए अपना लिंक शेयर करें।',
    claimTrade:
      'कोई व्यवसाय आवेदन करने के {days} दिनों के अंदर किसी दूसरे ट्रेड खाते का कोड डालता है। एक ही कोड गिना जाता है।',
    claimCustomer:
      'अगर किसी दोस्त ने आपको कोड दिया है, तो जुड़ने के {days} दिनों के अंदर उसे डालें। हर व्यक्ति का एक ही कोड गिना जाता है।',
    codeLabel: 'रेफ़रल कोड',
    useCode: 'यह कोड इस्तेमाल करें',
    metaTitle: 'किसी दोस्त को रेफ़र करें',
    eyebrow: 'आपका खाता',
    title: 'किसी दोस्त को रेफ़र करें',
    unavailable: 'आपका रेफ़रल कोड अभी उपलब्ध नहीं है; फिर से कोशिश करने के लिए रिफ़्रेश करें।',
    yourCode: 'आपका कोड',
    noCoupons:
      'अभी इस्तेमाल करने के लिए कोई कूपन नहीं। आपके दोस्त का पहला ऑर्डर रखे जाने के बाद इनाम यहाँ दिखेगा।',
    referredQuestion: 'क्या आपको किसी ने रेफ़र किया था?',
  },
  kn: {
    yourLink: 'ನಿಮ್ಮ ಲಿಂಕ್',
    copyLink: 'ಲಿಂಕ್ ನಕಲಿಸಿ',
    shareWhatsapp: 'WhatsApp ನಲ್ಲಿ ಹಂಚಿಕೊಳ್ಳಿ',
    howItWorks: 'ಇದು ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ',
    businessesReferred: 'ನೀವು ರೆಫರ್ ಮಾಡಿದ ವ್ಯವಹಾರಗಳು',
    friendsReferred: 'ನೀವು ರೆಫರ್ ಮಾಡಿದ ಸ್ನೇಹಿತರು',
    noBusinesses: 'ಇನ್ನೂ ಯಾವುದೇ ವ್ಯವಹಾರ ನಿಮ್ಮ ಟ್ರೇಡ್ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿಲ್ಲ.',
    noFriends: 'ಇನ್ನೂ ಯಾರೂ ನಿಮ್ಮ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿಲ್ಲ. ಪ್ರಾರಂಭಿಸಲು ನಿಮ್ಮ ಲಿಂಕ್ ಹಂಚಿಕೊಳ್ಳಿ.',
    claimTrade:
      'ಒಂದು ವ್ಯವಹಾರ ಅರ್ಜಿ ಸಲ್ಲಿಸಿದ {days} ದಿನಗಳೊಳಗೆ ಇನ್ನೊಂದು ಟ್ರೇಡ್ ಖಾತೆಯ ಕೋಡ್ ನಮೂದಿಸುತ್ತದೆ. ಒಂದೇ ಕೋಡ್ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ.',
    claimCustomer:
      'ಸ್ನೇಹಿತರು ನಿಮಗೆ ಕೋಡ್ ನೀಡಿದ್ದರೆ, ಸೇರಿದ {days} ದಿನಗಳೊಳಗೆ ಅದನ್ನು ನಮೂದಿಸಿ. ಪ್ರತಿ ವ್ಯಕ್ತಿಗೆ ಒಂದೇ ಕೋಡ್ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ.',
    codeLabel: 'ರೆಫರಲ್ ಕೋಡ್',
    useCode: 'ಈ ಕೋಡ್ ಬಳಸಿ',
    metaTitle: 'ಸ್ನೇಹಿತರನ್ನು ರೆಫರ್ ಮಾಡಿ',
    eyebrow: 'ನಿಮ್ಮ ಖಾತೆ',
    title: 'ಸ್ನೇಹಿತರನ್ನು ರೆಫರ್ ಮಾಡಿ',
    unavailable: 'ನಿಮ್ಮ ರೆಫರಲ್ ಕೋಡ್ ಸ್ವಲ್ಪ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    yourCode: 'ನಿಮ್ಮ ಕೋಡ್',
    noCoupons:
      'ಬಳಸಲು ಇನ್ನೂ ಕೂಪನ್‌ಗಳಿಲ್ಲ. ನಿಮ್ಮ ಸ್ನೇಹಿತರ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡ ನಂತರ ಬಹುಮಾನ ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ.',
    referredQuestion: 'ನಿಮ್ಮನ್ನು ಯಾರಾದರೂ ರೆಫರ್ ಮಾಡಿದ್ದರೇ?',
  },
});
