// The defect-liability holdback on the customer's project page (lib/account/holdback.ts,
// components/account/project-holdback.tsx; defect-holdback.md §8).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsHoldback = defineCatalogue('projectsHoldback', {
  en: {
    title: 'Defect-liability holdback',
    lede: 'Part of your handover payment is kept back after handover, in case defects need fixing.',
    funding: '{amount} of your handover payment will be kept back once you pay it.',
    heldBefore: '{amount} is kept back for {months} months after handover.',
    heldUntil:
      '{amount} is kept back until {date}. It then goes to the contractor, unless a warranty claim is still open.',
    claim: 'Found a defect? File a claim from your warranty wallet.',
    deductionPending:
      'Our team is reviewing the use of {deduct} of it for defects that were not fixed.',
    deducting: '{deduct} of it is being refunded to you for defects that were not fixed.',
    deducted: '{deduct} of it was refunded to you for defects that were not fixed.',
    reason: 'Why: {reason}',
    restReleased: 'The rest, {rest}, has been paid to the contractor.',
    released: 'The {amount} kept back has been paid to the contractor.',
    refunded: 'The {amount} kept back has been refunded to you.',
  },
  hi: {
    title: 'दोष-दायित्व रोक राशि',
    lede: 'हैंडओवर भुगतान का एक हिस्सा हैंडओवर के बाद रोका जाता है, ताकि दोष ठीक कराए जा सकें।',
    funding: 'भुगतान करने पर आपके हैंडओवर भुगतान में से {amount} रोका जाएगा।',
    heldBefore: 'हैंडओवर के बाद {months} महीने तक {amount} रोका जाता है।',
    heldUntil:
      '{amount} {date} तक रोका गया है। फिर यह ठेकेदार को जाएगा, जब तक कोई वारंटी दावा खुला न हो।',
    claim: 'कोई दोष मिला? अपने वारंटी वॉलेट से दावा दर्ज करें।',
    deductionPending:
      'हमारी टीम ठीक न किए गए दोषों के लिए इसमें से {deduct} के उपयोग की समीक्षा कर रही है।',
    deducting: 'ठीक न किए गए दोषों के लिए इसमें से {deduct} आपको वापस किया जा रहा है।',
    deducted: 'ठीक न किए गए दोषों के लिए इसमें से {deduct} आपको वापस किया गया।',
    reason: 'कारण: {reason}',
    restReleased: 'बाकी {rest} ठेकेदार को दे दिया गया है।',
    released: 'रोका गया {amount} ठेकेदार को दे दिया गया है।',
    refunded: 'रोका गया {amount} आपको वापस कर दिया गया है।',
  },
  kn: {
    title: 'ದೋಷ-ಹೊಣೆಗಾರಿಕೆ ತಡೆಹಿಡಿತ',
    lede: 'ದೋಷಗಳನ್ನು ಸರಿಪಡಿಸಬೇಕಾದರೆ ಎಂದು ಹಸ್ತಾಂತರ ಪಾವತಿಯ ಒಂದು ಭಾಗವನ್ನು ಹಸ್ತಾಂತರದ ನಂತರ ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    funding: 'ನೀವು ಪಾವತಿಸಿದಾಗ ನಿಮ್ಮ ಹಸ್ತಾಂತರ ಪಾವತಿಯಿಂದ {amount} ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    heldBefore: 'ಹಸ್ತಾಂತರದ ನಂತರ {months} ತಿಂಗಳು {amount} ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    heldUntil:
      '{amount} ಅನ್ನು {date} ವರೆಗೆ ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ವಾರಂಟಿ ಕ್ಲೇಮ್ ತೆರೆದಿರದಿದ್ದರೆ ನಂತರ ಅದು ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹೋಗುತ್ತದೆ.',
    claim: 'ದೋಷ ಕಂಡುಬಂದಿದೆಯೇ? ನಿಮ್ಮ ವಾರಂಟಿ ವ್ಯಾಲೆಟ್‌ನಿಂದ ಕ್ಲೇಮ್ ಸಲ್ಲಿಸಿ.',
    deductionPending: 'ಸರಿಪಡಿಸದ ದೋಷಗಳಿಗಾಗಿ ಇದರಲ್ಲಿ {deduct} ಬಳಕೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸುತ್ತಿದೆ.',
    deducting: 'ಸರಿಪಡಿಸದ ದೋಷಗಳಿಗಾಗಿ ಇದರಲ್ಲಿ {deduct} ನಿಮಗೆ ಮರುಪಾವತಿಯಾಗುತ್ತಿದೆ.',
    deducted: 'ಸರಿಪಡಿಸದ ದೋಷಗಳಿಗಾಗಿ ಇದರಲ್ಲಿ {deduct} ನಿಮಗೆ ಮರುಪಾವತಿಯಾಗಿದೆ.',
    reason: 'ಕಾರಣ: {reason}',
    restReleased: 'ಉಳಿದ {rest} ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಯಾಗಿದೆ.',
    released: 'ತಡೆಹಿಡಿದ {amount} ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಯಾಗಿದೆ.',
    refunded: 'ತಡೆಹಿಡಿದ {amount} ನಿಮಗೆ ಮರುಪಾವತಿಯಾಗಿದೆ.',
  },
});
