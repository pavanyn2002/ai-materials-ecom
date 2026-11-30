// A supplier's invite in words (lib/account/supplier-invite.ts): who invited, links not added.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountSupplierInvite = defineCatalogue('libAccountSupplierInvite', {
  en: {
    'refusal.already':
      'You joined through another supplier’s invite before, so this link was not added: the first invite stands. Your application goes ahead as usual.',
    'refusal.existing':
      'Supplier invites are for accounts made in the last week, and yours is older, so this one was not added. You can still apply as usual.',
    'refusal.self':
      'This invite is from a business you belong to, so it was not added. You can still apply as usual.',
    'refusal.unknown':
      'We could not find that invite; the link may be incomplete. You can still apply as usual.',
    'refusal.unavailable':
      'We could not add your supplier’s invite just now. You can still apply as usual.',
    'refusal.signed_out':
      'We could not add your supplier’s invite just now. You can still apply as usual.',
    invitedBy: 'Invited by {seller}: your application is fast-tracked.',
    aSupplier: 'a supplier you buy from',
  },
  hi: {
    'refusal.already':
      'आप पहले किसी दूसरे सप्लायर के आमंत्रण से जुड़ चुके हैं, इसलिए यह लिंक नहीं जोड़ा गया: पहला आमंत्रण ही मान्य है। आपका आवेदन हमेशा की तरह आगे बढ़ेगा।',
    'refusal.existing':
      'सप्लायर आमंत्रण पिछले हफ़्ते बने खातों के लिए हैं, और आपका खाता पुराना है, इसलिए यह नहीं जोड़ा गया। आप फिर भी हमेशा की तरह आवेदन कर सकते हैं।',
    'refusal.self':
      'यह आमंत्रण उस व्यवसाय से है जिसके आप सदस्य हैं, इसलिए इसे नहीं जोड़ा गया। आप फिर भी हमेशा की तरह आवेदन कर सकते हैं।',
    'refusal.unknown':
      'हमें वह आमंत्रण नहीं मिला; शायद लिंक अधूरा है। आप फिर भी हमेशा की तरह आवेदन कर सकते हैं।',
    'refusal.unavailable':
      'हम अभी आपके सप्लायर का आमंत्रण नहीं जोड़ सके। आप फिर भी हमेशा की तरह आवेदन कर सकते हैं।',
    'refusal.signed_out':
      'हम अभी आपके सप्लायर का आमंत्रण नहीं जोड़ सके। आप फिर भी हमेशा की तरह आवेदन कर सकते हैं।',
    invitedBy: '{seller} ने आमंत्रित किया: आपके आवेदन को प्राथमिकता दी जा रही है।',
    aSupplier: 'आपके एक सप्लायर',
  },
  kn: {
    'refusal.already':
      'ನೀವು ಈ ಹಿಂದೆ ಇನ್ನೊಬ್ಬ ಪೂರೈಕೆದಾರರ ಆಹ್ವಾನದ ಮೂಲಕ ಸೇರಿದ್ದೀರಿ, ಹಾಗಾಗಿ ಈ ಲಿಂಕ್ ಸೇರಿಸಲಾಗಿಲ್ಲ: ಮೊದಲ ಆಹ್ವಾನವೇ ಮಾನ್ಯ. ನಿಮ್ಮ ಅರ್ಜಿ ಎಂದಿನಂತೆ ಮುಂದುವರಿಯುತ್ತದೆ.',
    'refusal.existing':
      'ಪೂರೈಕೆದಾರರ ಆಹ್ವಾನಗಳು ಕಳೆದ ವಾರದಲ್ಲಿ ಮಾಡಿದ ಖಾತೆಗಳಿಗೆ ಮಾತ್ರ, ಮತ್ತು ನಿಮ್ಮದು ಹಳೆಯದು, ಹಾಗಾಗಿ ಇದನ್ನು ಸೇರಿಸಲಾಗಿಲ್ಲ. ನೀವು ಎಂದಿನಂತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದು.',
    'refusal.self':
      'ಈ ಆಹ್ವಾನ ನೀವು ಸೇರಿರುವ ವ್ಯವಹಾರದಿಂದ ಬಂದಿದೆ, ಹಾಗಾಗಿ ಇದನ್ನು ಸೇರಿಸಲಾಗಿಲ್ಲ. ನೀವು ಎಂದಿನಂತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದು.',
    'refusal.unknown':
      'ಆ ಆಹ್ವಾನ ನಮಗೆ ಸಿಗಲಿಲ್ಲ; ಲಿಂಕ್ ಅಪೂರ್ಣವಾಗಿರಬಹುದು. ನೀವು ಎಂದಿನಂತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದು.',
    'refusal.unavailable':
      'ಸದ್ಯಕ್ಕೆ ನಿಮ್ಮ ಪೂರೈಕೆದಾರರ ಆಹ್ವಾನವನ್ನು ಸೇರಿಸಲು ನಮಗೆ ಆಗಲಿಲ್ಲ. ನೀವು ಎಂದಿನಂತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದು.',
    'refusal.signed_out':
      'ಸದ್ಯಕ್ಕೆ ನಿಮ್ಮ ಪೂರೈಕೆದಾರರ ಆಹ್ವಾನವನ್ನು ಸೇರಿಸಲು ನಮಗೆ ಆಗಲಿಲ್ಲ. ನೀವು ಎಂದಿನಂತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದು.',
    invitedBy: '{seller} ಆಹ್ವಾನಿಸಿದ್ದಾರೆ: ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ಆದ್ಯತೆಯ ಮೇಲೆ ಪರಿಗಣಿಸಲಾಗುತ್ತಿದೆ.',
    aSupplier: 'ನೀವು ಖರೀದಿಸುವ ಒಬ್ಬ ಪೂರೈಕೆದಾರರು',
  },
});
