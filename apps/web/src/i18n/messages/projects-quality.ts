// Quality and snags on the project home (components/account/project-quality): the checks, the
// snag list with the customer's steps, and raising a snag.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsQuality = defineCatalogue('projectsQuality', {
  en: {
    photoAlt: '{title}, photo {n}',
    verify: 'It is fixed: verify<hidden> {title}</hidden>',
    notFixed: 'It is not fixed',
    stillWrong: 'What is still wrong?',
    sendBack: 'Send it back',
    acceptSummary: 'Accept it as it is',
    acceptWords: 'In your own words, what you accept',
    acknowledge:
      'I accept this snag as it is. The money it holds, the handover retention included, may then be released to my contractor without it being fixed.',
    acceptButton: 'Accept in writing',
    withdrawSummary: 'Withdraw this snag',
    why: 'Why?',
    withdraw: 'Withdraw',
    title: 'Quality and snags',
    intro:
      'Each milestone is checked against the quality checklist in your contract (Exhibit A). A snag holds its milestone’s money, and the handover retention waits for every snag.',
    holding:
      '{n, plural, one {# snag open: the handover payment waits for it.} other {# snags open: the handover payment waits for them.}}',
    raisedBy: '{milestone} · raised by {who, select, customer {you} other {our team}} {date}',
    fix: 'Your contractor’s fix ({date}): {note}',
    fixPhotos: '{title}, the fix',
    accepted: 'You accepted it: “{statement}”',
    noSnags: 'No snags. If something is not right, raise one below with a photo.',
    raiseSummary: 'Raise a snag',
    whichPart: 'Which part of the work?',
    handoverSuffix: ' (handover)',
    whatWrong: 'What is wrong?',
    details: 'Details (optional)',
    photos: 'Photos of it (1 to {max})',
    raiseButton: 'Raise the snag',
  },
  hi: {
    photoAlt: '{title}, फ़ोटो {n}',
    verify: 'यह ठीक हो गया है: पुष्टि करें<hidden> {title}</hidden>',
    notFixed: 'यह ठीक नहीं हुआ',
    stillWrong: 'अब भी क्या गलत है?',
    sendBack: 'इसे वापस भेजें',
    acceptSummary: 'जैसा है वैसा स्वीकार करें',
    acceptWords: 'अपने शब्दों में, आप क्या स्वीकार करते हैं',
    acknowledge:
      'मैं इस कमी को जैसी है वैसी स्वीकार करता/करती हूँ। इसके कारण रोका गया पैसा, हैंडओवर का रोका गया हिस्सा भी, इसके ठीक हुए बिना मेरे ठेकेदार को जारी किया जा सकता है।',
    acceptButton: 'लिखकर स्वीकार करें',
    withdrawSummary: 'यह कमी वापस लें',
    why: 'क्यों?',
    withdraw: 'वापस लें',
    title: 'गुणवत्ता और कमियाँ',
    intro:
      'हर माइलस्टोन को आपके अनुबंध (Exhibit A) की गुणवत्ता जाँच-सूची से जाँचा जाता है। कोई कमी उसके माइलस्टोन का पैसा रोकती है, और हैंडओवर का रोका गया हिस्सा हर कमी के ठीक होने तक रुका रहता है।',
    holding:
      '{n, plural, one {# कमी खुली है: हैंडओवर का भुगतान इसके लिए रुका है।} other {# कमियाँ खुली हैं: हैंडओवर का भुगतान इनके लिए रुका है।}}',
    raisedBy: '{milestone} · {who, select, customer {आपने} other {हमारी टीम ने}} {date} को बताई',
    fix: 'आपके ठेकेदार का सुधार ({date}): {note}',
    fixPhotos: '{title}, सुधार',
    accepted: 'आपने इसे स्वीकार किया: “{statement}”',
    noSnags: 'कोई कमी नहीं। अगर कुछ ठीक नहीं है, तो नीचे फ़ोटो के साथ बताएँ।',
    raiseSummary: 'कमी बताएँ',
    whichPart: 'काम का कौन-सा हिस्सा?',
    handoverSuffix: ' (हैंडओवर)',
    whatWrong: 'क्या गलत है?',
    details: 'विवरण (वैकल्पिक)',
    photos: 'इसकी फ़ोटो (1 से {max})',
    raiseButton: 'कमी दर्ज करें',
  },
  kn: {
    photoAlt: '{title}, ಫೋಟೋ {n}',
    verify: 'ಇದು ಸರಿಯಾಗಿದೆ: ದೃಢೀಕರಿಸಿ<hidden> {title}</hidden>',
    notFixed: 'ಇದು ಸರಿಯಾಗಿಲ್ಲ',
    stillWrong: 'ಇನ್ನೂ ಏನು ತಪ್ಪಾಗಿದೆ?',
    sendBack: 'ಇದನ್ನು ಹಿಂದಕ್ಕೆ ಕಳುಹಿಸಿ',
    acceptSummary: 'ಇದ್ದಂತೆಯೇ ಒಪ್ಪಿಕೊಳ್ಳಿ',
    acceptWords: 'ನಿಮ್ಮ ಸ್ವಂತ ಮಾತುಗಳಲ್ಲಿ, ನೀವು ಏನನ್ನು ಒಪ್ಪಿಕೊಳ್ಳುತ್ತೀರಿ',
    acknowledge:
      'ಈ ದೋಷವನ್ನು ಇದ್ದಂತೆಯೇ ನಾನು ಒಪ್ಪಿಕೊಳ್ಳುತ್ತೇನೆ. ಇದು ತಡೆಹಿಡಿದಿರುವ ಹಣ, ಹಸ್ತಾಂತರದ ತಡೆಹಿಡಿದ ಮೊತ್ತವೂ ಸೇರಿ, ಇದನ್ನು ಸರಿಪಡಿಸದೆಯೇ ನನ್ನ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಬಿಡುಗಡೆಯಾಗಬಹುದು.',
    acceptButton: 'ಬರಹದಲ್ಲಿ ಒಪ್ಪಿಕೊಳ್ಳಿ',
    withdrawSummary: 'ಈ ದೋಷವನ್ನು ಹಿಂಪಡೆಯಿರಿ',
    why: 'ಏಕೆ?',
    withdraw: 'ಹಿಂಪಡೆಯಿರಿ',
    title: 'ಗುಣಮಟ್ಟ ಮತ್ತು ದೋಷಗಳು',
    intro:
      'ಪ್ರತಿ ಮೈಲ್‌ಸ್ಟೋನ್ ಅನ್ನು ನಿಮ್ಮ ಒಪ್ಪಂದದ (Exhibit A) ಗುಣಮಟ್ಟ ಪರಿಶೀಲನಾ ಪಟ್ಟಿಯೊಂದಿಗೆ ಪರಿಶೀಲಿಸಲಾಗುತ್ತದೆ. ದೋಷವು ಅದರ ಮೈಲ್‌ಸ್ಟೋನ್‌ನ ಹಣವನ್ನು ತಡೆಹಿಡಿಯುತ್ತದೆ, ಮತ್ತು ಹಸ್ತಾಂತರದ ತಡೆಹಿಡಿದ ಮೊತ್ತ ಎಲ್ಲಾ ದೋಷಗಳಿಗಾಗಿ ಕಾಯುತ್ತದೆ.',
    holding:
      '{n, plural, one {# ದೋಷ ತೆರೆದಿದೆ: ಹಸ್ತಾಂತರದ ಪಾವತಿ ಅದಕ್ಕಾಗಿ ಕಾಯುತ್ತಿದೆ.} other {# ದೋಷಗಳು ತೆರೆದಿವೆ: ಹಸ್ತಾಂತರದ ಪಾವತಿ ಅವುಗಳಿಗಾಗಿ ಕಾಯುತ್ತಿದೆ.}}',
    raisedBy:
      '{milestone} · {who, select, customer {ನೀವು} other {ನಮ್ಮ ತಂಡ}} {date} ರಂದು ತಿಳಿಸಿದ್ದು',
    fix: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ಸರಿಪಡಿಕೆ ({date}): {note}',
    fixPhotos: '{title}, ಸರಿಪಡಿಕೆ',
    accepted: 'ನೀವು ಇದನ್ನು ಒಪ್ಪಿಕೊಂಡಿದ್ದೀರಿ: “{statement}”',
    noSnags: 'ಯಾವುದೇ ದೋಷಗಳಿಲ್ಲ. ಏನಾದರೂ ಸರಿಯಿಲ್ಲದಿದ್ದರೆ, ಕೆಳಗೆ ಫೋಟೋದೊಂದಿಗೆ ತಿಳಿಸಿ.',
    raiseSummary: 'ದೋಷವನ್ನು ತಿಳಿಸಿ',
    whichPart: 'ಕೆಲಸದ ಯಾವ ಭಾಗ?',
    handoverSuffix: ' (ಹಸ್ತಾಂತರ)',
    whatWrong: 'ಏನು ತಪ್ಪಾಗಿದೆ?',
    details: 'ವಿವರಗಳು (ಐಚ್ಛಿಕ)',
    photos: 'ಅದರ ಫೋಟೋಗಳು (1 ರಿಂದ {max})',
    raiseButton: 'ದೋಷವನ್ನು ದಾಖಲಿಸಿ',
  },
});
