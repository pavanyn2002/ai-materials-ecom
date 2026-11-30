// Delay terms on the project home (components/account/project-delays, delay-terms.md §6): the
// agreed completion date, its credit a week late, the hold-ups that move it, and the credit.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsDelays = defineCatalogue('projectsDelays', {
  en: {
    title: 'Completion date and delay credit',
    proposed:
      'Your contractor proposes to finish by {date}. For each full week later, {weekly} of the contract ({weeklyRupees}) comes back to you from the handover payment, up to {cap} ({capRupees}).',
    proposedNote:
      'Days you hold the work up (site access, late approvals, your own changes) or a government ban on work move the date on, once you accept them.',
    agree: 'Agree to these terms',
    decline: 'Decline',
    agreed:
      'Agreed: finish by {date}; {weekly} of the contract back to you for each full week later, up to {cap}.',
    dueOn: 'With the hold-ups accepted, the date is now {date}.',
    wouldEarn:
      'If the work finishes on the forecast {date}, {rupees} comes back to you from the handover payment.',
    onTrack: 'The forecast finish, {date}, is within the agreed date.',
    credit:
      'Handed over on {date}, {late, plural, =0 {on time} one {# day late} other {# days late}}.',
    creditNone: 'No delay credit is due.',
    creditRefunding: '{rupees} is on its way back to you.',
    creditRefunded: '{rupees} was refunded to you.',
    creditRecorded:
      '{rupees} is due to you as the delay credit; this project is paid directly, so settle it with your contractor.',
    creditFailed: '{rupees} could not be refunded yet; our team is retrying it.',
    declined: 'You declined the proposed terms.',
    withdrawn: 'Your contractor withdrew the proposed terms.',
    holdups: 'Hold-ups your contractor logged',
    kindCustomer: 'Held up by the customer',
    kindWorkBan: 'Government ban on work',
    days: '{from} to {to}',
    statusClaimed: 'Waiting for your answer',
    statusAccepted: 'Accepted',
    statusDisputed: 'Disputed: our team will decide',
    statusUpheld: 'Upheld by our team',
    statusRejected: 'Rejected by our team',
    statusWithdrawn: 'Withdrawn',
    accept: 'Accept these days',
    dispute: 'Dispute',
    disputeWhy: 'Why are these days not down to you?',
    disputeSend: 'Send the dispute',
  },
  hi: {
    title: 'पूर्णता तिथि और देरी क्रेडिट',
    proposed:
      'आपका ठेकेदार {date} तक काम पूरा करने का प्रस्ताव देता है। इसके बाद हर पूरे हफ़्ते की देरी पर अनुबंध का {weekly} ({weeklyRupees}) हैंडओवर भुगतान से आपको वापस मिलेगा, अधिकतम {cap} ({capRupees})।',
    proposedNote:
      'आपकी वजह से काम रुकने के दिन (साइट तक पहुँच, देर से मंज़ूरी, आपके अपने बदलाव) या काम पर सरकारी रोक, आपके स्वीकार करने पर तिथि को आगे बढ़ाते हैं।',
    agree: 'इन शर्तों पर सहमति दें',
    decline: 'अस्वीकार करें',
    agreed:
      'सहमति: {date} तक पूरा करना; हर पूरे हफ़्ते की देरी पर अनुबंध का {weekly} आपको वापस, अधिकतम {cap}।',
    dueOn: 'स्वीकार की गई रुकावटों के साथ, तिथि अब {date} है।',
    wouldEarn:
      'यदि काम अनुमानित {date} को पूरा होता है, तो हैंडओवर भुगतान से {rupees} आपको वापस मिलेगा।',
    onTrack: 'अनुमानित समाप्ति, {date}, तय तिथि के भीतर है।',
    credit:
      '{date} को हैंडओवर हुआ, {late, plural, =0 {समय पर} one {# दिन देर से} other {# दिन देर से}}।',
    creditNone: 'कोई देरी क्रेडिट देय नहीं है।',
    creditRefunding: '{rupees} आपको वापस भेजा जा रहा है।',
    creditRefunded: '{rupees} आपको वापस कर दिया गया।',
    creditRecorded:
      '{rupees} देरी क्रेडिट के रूप में आपको देय है; इस प्रोजेक्ट का भुगतान सीधे होता है, इसलिए इसे अपने ठेकेदार के साथ निपटाएँ।',
    creditFailed: '{rupees} अभी वापस नहीं हो सका; हमारी टीम फिर से कोशिश कर रही है।',
    declined: 'आपने प्रस्तावित शर्तें अस्वीकार कीं।',
    withdrawn: 'आपके ठेकेदार ने प्रस्तावित शर्तें वापस ले लीं।',
    holdups: 'आपके ठेकेदार द्वारा दर्ज रुकावटें',
    kindCustomer: 'ग्राहक की वजह से रुका',
    kindWorkBan: 'काम पर सरकारी रोक',
    days: '{from} से {to}',
    statusClaimed: 'आपके जवाब की प्रतीक्षा',
    statusAccepted: 'स्वीकार किया गया',
    statusDisputed: 'आपत्ति: हमारी टीम तय करेगी',
    statusUpheld: 'हमारी टीम ने माना',
    statusRejected: 'हमारी टीम ने नहीं माना',
    statusWithdrawn: 'वापस लिया गया',
    accept: 'ये दिन स्वीकार करें',
    dispute: 'आपत्ति करें',
    disputeWhy: 'ये दिन आपकी वजह से क्यों नहीं हैं?',
    disputeSend: 'आपत्ति भेजें',
  },
  kn: {
    title: 'ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ ಮತ್ತು ವಿಳಂಬ ಕ್ರೆಡಿಟ್',
    proposed:
      'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು {date} ರೊಳಗೆ ಮುಗಿಸುವುದಾಗಿ ಸೂಚಿಸುತ್ತಾರೆ. ಅದರ ನಂತರದ ಪ್ರತಿ ಪೂರ್ಣ ವಾರಕ್ಕೆ ಒಪ್ಪಂದದ {weekly} ({weeklyRupees}) ಹಸ್ತಾಂತರ ಪಾವತಿಯಿಂದ ನಿಮಗೆ ಹಿಂತಿರುಗುತ್ತದೆ, ಗರಿಷ್ಠ {cap} ({capRupees}).',
    proposedNote:
      'ನಿಮ್ಮಿಂದ ಕೆಲಸ ನಿಂತ ದಿನಗಳು (ಸೈಟ್ ಪ್ರವೇಶ, ತಡವಾದ ಅನುಮೋದನೆ, ನಿಮ್ಮ ಬದಲಾವಣೆಗಳು) ಅಥವಾ ಕೆಲಸದ ಮೇಲೆ ಸರ್ಕಾರದ ನಿಷೇಧ, ನೀವು ಒಪ್ಪಿದ ಮೇಲೆ ದಿನಾಂಕವನ್ನು ಮುಂದೂಡುತ್ತವೆ.',
    agree: 'ಈ ಷರತ್ತುಗಳಿಗೆ ಒಪ್ಪಿ',
    decline: 'ನಿರಾಕರಿಸಿ',
    agreed:
      'ಒಪ್ಪಲಾಗಿದೆ: {date} ರೊಳಗೆ ಮುಗಿಸುವುದು; ನಂತರದ ಪ್ರತಿ ಪೂರ್ಣ ವಾರಕ್ಕೆ ಒಪ್ಪಂದದ {weekly} ನಿಮಗೆ ಹಿಂತಿರುಗುತ್ತದೆ, ಗರಿಷ್ಠ {cap}.',
    dueOn: 'ಒಪ್ಪಿದ ತಡೆಗಳೊಂದಿಗೆ ದಿನಾಂಕ ಈಗ {date}.',
    wouldEarn:
      'ಕೆಲಸ ಅಂದಾಜಿನ {date} ರಂದು ಮುಗಿದರೆ, ಹಸ್ತಾಂತರ ಪಾವತಿಯಿಂದ {rupees} ನಿಮಗೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
    onTrack: 'ಅಂದಾಜು ಮುಕ್ತಾಯ, {date}, ಒಪ್ಪಿದ ದಿನಾಂಕದೊಳಗಿದೆ.',
    credit:
      '{date} ರಂದು ಹಸ್ತಾಂತರಿಸಲಾಗಿದೆ, {late, plural, =0 {ಸಮಯಕ್ಕೆ ಸರಿಯಾಗಿ} one {# ದಿನ ತಡವಾಗಿ} other {# ದಿನಗಳು ತಡವಾಗಿ}}.',
    creditNone: 'ಯಾವುದೇ ವಿಳಂಬ ಕ್ರೆಡಿಟ್ ಬಾಕಿ ಇಲ್ಲ.',
    creditRefunding: '{rupees} ನಿಮಗೆ ಹಿಂತಿರುಗುವ ದಾರಿಯಲ್ಲಿದೆ.',
    creditRefunded: '{rupees} ನಿಮಗೆ ಮರುಪಾವತಿಯಾಗಿದೆ.',
    creditRecorded:
      '{rupees} ವಿಳಂಬ ಕ್ರೆಡಿಟ್ ಆಗಿ ನಿಮಗೆ ಬಾಕಿ ಇದೆ; ಈ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ನೇರವಾಗಿ ಪಾವತಿಸಲಾಗುತ್ತದೆ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರೊಂದಿಗೆ ಇತ್ಯರ್ಥಗೊಳಿಸಿ.',
    creditFailed: '{rupees} ಇನ್ನೂ ಮರುಪಾವತಿಯಾಗಿಲ್ಲ; ನಮ್ಮ ತಂಡ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸುತ್ತಿದೆ.',
    declined: 'ನೀವು ಸೂಚಿಸಿದ ಷರತ್ತುಗಳನ್ನು ನಿರಾಕರಿಸಿದ್ದೀರಿ.',
    withdrawn: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಸೂಚಿಸಿದ ಷರತ್ತುಗಳನ್ನು ಹಿಂಪಡೆದಿದ್ದಾರೆ.',
    holdups: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ದಾಖಲಿಸಿದ ತಡೆಗಳು',
    kindCustomer: 'ಗ್ರಾಹಕರಿಂದ ತಡೆ',
    kindWorkBan: 'ಕೆಲಸದ ಮೇಲೆ ಸರ್ಕಾರದ ನಿಷೇಧ',
    days: '{from} ರಿಂದ {to}',
    statusClaimed: 'ನಿಮ್ಮ ಉತ್ತರಕ್ಕಾಗಿ ಕಾಯುತ್ತಿದೆ',
    statusAccepted: 'ಒಪ್ಪಲಾಗಿದೆ',
    statusDisputed: 'ಆಕ್ಷೇಪಿಸಲಾಗಿದೆ: ನಮ್ಮ ತಂಡ ನಿರ್ಧರಿಸುತ್ತದೆ',
    statusUpheld: 'ನಮ್ಮ ತಂಡ ಒಪ್ಪಿದೆ',
    statusRejected: 'ನಮ್ಮ ತಂಡ ತಿರಸ್ಕರಿಸಿದೆ',
    statusWithdrawn: 'ಹಿಂಪಡೆಯಲಾಗಿದೆ',
    accept: 'ಈ ದಿನಗಳನ್ನು ಒಪ್ಪಿ',
    dispute: 'ಆಕ್ಷೇಪಿಸಿ',
    disputeWhy: 'ಈ ದಿನಗಳು ನಿಮ್ಮಿಂದ ಏಕೆ ಅಲ್ಲ?',
    disputeSend: 'ಆಕ್ಷೇಪ ಕಳುಹಿಸಿ',
  },
});
