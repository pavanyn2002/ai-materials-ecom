// A milestone's payment by bank transfer (account/projects/[id]/milestones/[milestoneId]/funding).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsFunding = defineCatalogue('projectsFunding', {
  en: {
    metaTitle: 'Pay by bank transfer',
    yourProject: 'Your project',
    milestoneState: '{milestone}: {state}.',
    backToProject: 'Back to your project',
    titleEscrow: 'Pay for {milestone} into bank escrow',
    titleTransfer: 'Pay for {milestone} by bank transfer',
    payAtCheckout: 'Pay at the checkout instead',
    checkTransfers: 'Check for new transfers',
  },
  hi: {
    metaTitle: 'बैंक ट्रांसफ़र से भुगतान करें',
    yourProject: 'आपका प्रोजेक्ट',
    milestoneState: '{milestone}: {state}।',
    backToProject: 'अपने प्रोजेक्ट पर वापस जाएँ',
    titleEscrow: '{milestone} का भुगतान बैंक एस्क्रो में करें',
    titleTransfer: '{milestone} का भुगतान बैंक ट्रांसफ़र से करें',
    payAtCheckout: 'इसके बजाय चेकआउट पर भुगतान करें',
    checkTransfers: 'नए ट्रांसफ़र देखें',
  },
  kn: {
    metaTitle: 'ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಪಾವತಿಸಿ',
    yourProject: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್',
    milestoneState: '{milestone}: {state}.',
    backToProject: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಹಿಂತಿರುಗಿ',
    titleEscrow: '{milestone} ಗಾಗಿ ಬ್ಯಾಂಕ್ ಎಸ್ಕ್ರೋಗೆ ಪಾವತಿಸಿ',
    titleTransfer: '{milestone} ಗಾಗಿ ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಪಾವತಿಸಿ',
    payAtCheckout: 'ಬದಲಿಗೆ ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಿ',
    checkTransfers: 'ಹೊಸ ವರ್ಗಾವಣೆಗಳನ್ನು ಪರಿಶೀಲಿಸಿ',
  },
});
