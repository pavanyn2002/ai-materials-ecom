// Quick jobs in words (lib/account/jobs.ts): a job's state, its money and its time.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountJobs = defineCatalogue('libAccountJobs', {
  en: {
    'status.pending_payment': 'Waiting for payment',
    'status.unscheduled': 'Paid, a time to choose after delivery',
    'status.paid': 'Paid, confirming a professional',
    'status.assigned': 'Professional asked to confirm',
    'status.accepted': 'Professional confirmed',
    'status.completed': 'Done, waiting for your approval',
    'status.issue': 'Issue under review',
    'status.approved': 'Approved, being paid out',
    'status.settling': 'Settled in part',
    'status.released': 'Paid to the professional',
    'status.refunding': 'Being refunded',
    'status.refunded': 'Refunded to you',
    'status.cancelled': 'Cancelled',
    theProfessional: 'the professional',
    moneyToPay: '{amount} to pay. The time is held for you for 30 minutes.',
    moneyInstallation:
      '{amount} held for the installation. It goes to the professional only when you approve the work.',
    moneyInstallationShare:
      '{amount} held for the installation. {work} of it goes to the professional only when you approve the work.',
    moneyHeld: '{amount} held for this job. It goes to {who} only when you approve the work.',
    moneyHeldShare:
      '{amount} held for this job. {work} of it goes to {who} only when you approve the work.',
    moneyApprove: '{amount} held. Approve and it goes to {who}.',
    moneyApproveShare: '{amount} held. Approve and {work} of it goes to {who}.',
    moneyApproveAuto:
      '{amount} held. Approve and it goes to {who}; if you do nothing it goes on {when}.',
    moneyApproveShareAuto:
      '{amount} held. Approve and {work} of it goes to {who}; if you do nothing it goes on {when}.',
    moneyIssue: '{amount} held while we look into your issue. Nothing is paid out meanwhile.',
    moneyApproved: '{work} approved, on its way to {who}.',
    moneyReleased: '{work} paid to {who}.',
    moneyReleasedOn: '{work} paid to {who} on {when}.',
    moneySettling:
      'Settled in part: some of your money is on its way back to the way you paid, the rest goes to {who}.',
    moneyRefunding: '{amount} being refunded to the way you paid.',
    moneyRefunded: '{amount} refunded to the way you paid.',
    moneyCancelled: 'Nothing was paid for this booking.',
    whenInWindow: 'Time to choose in its window',
    whenAfterDelivery: 'Time to choose after delivery',
  },
  hi: {
    'status.pending_payment': 'भुगतान की प्रतीक्षा',
    'status.unscheduled': 'भुगतान हो गया, डिलीवरी के बाद समय चुनना है',
    'status.paid': 'भुगतान हो गया, प्रोफ़ेशनल की पुष्टि हो रही है',
    'status.assigned': 'प्रोफ़ेशनल से पुष्टि करने को कहा गया',
    'status.accepted': 'प्रोफ़ेशनल ने पुष्टि की',
    'status.completed': 'काम हो गया, आपकी मंज़ूरी की प्रतीक्षा',
    'status.issue': 'समस्या की जाँच चल रही है',
    'status.approved': 'मंज़ूर, भुगतान किया जा रहा है',
    'status.settling': 'आंशिक रूप से निपटाया गया',
    'status.released': 'प्रोफ़ेशनल को भुगतान हो गया',
    'status.refunding': 'रिफ़ंड हो रहा है',
    'status.refunded': 'आपको रिफ़ंड हो गया',
    'status.cancelled': 'रद्द किया गया',
    theProfessional: 'प्रोफ़ेशनल',
    moneyToPay: '{amount} चुकाने हैं। समय आपके लिए 30 मिनट तक रोका गया है।',
    moneyInstallation:
      'इंस्टॉलेशन के लिए {amount} रोके गए हैं। यह प्रोफ़ेशनल को तभी जाएगा जब आप काम मंज़ूर करेंगे।',
    moneyInstallationShare:
      'इंस्टॉलेशन के लिए {amount} रोके गए हैं। इसमें से {work} प्रोफ़ेशनल को तभी जाएँगे जब आप काम मंज़ूर करेंगे।',
    moneyHeld: 'इस काम के लिए {amount} रोके गए हैं। यह {who} को तभी जाएगा जब आप काम मंज़ूर करेंगे।',
    moneyHeldShare:
      'इस काम के लिए {amount} रोके गए हैं। इसमें से {work} {who} को तभी जाएँगे जब आप काम मंज़ूर करेंगे।',
    moneyApprove: '{amount} रोके गए हैं। मंज़ूर करें और यह {who} को जाएगा।',
    moneyApproveShare: '{amount} रोके गए हैं। मंज़ूर करें और इसमें से {work} {who} को जाएँगे।',
    moneyApproveAuto:
      '{amount} रोके गए हैं। मंज़ूर करें और यह {who} को जाएगा; आप कुछ न करें तो यह {when} को चला जाएगा।',
    moneyApproveShareAuto:
      '{amount} रोके गए हैं। मंज़ूर करें और इसमें से {work} {who} को जाएँगे; आप कुछ न करें तो यह {when} को चला जाएगा।',
    moneyIssue:
      'जब तक हम आपकी समस्या देख रहे हैं, {amount} रोके गए हैं। इस बीच कुछ भी नहीं चुकाया जाता।',
    moneyApproved: '{work} मंज़ूर, {who} को भेजे जा रहे हैं।',
    moneyReleased: '{who} को {work} चुका दिए गए।',
    moneyReleasedOn: '{when} को {who} को {work} चुका दिए गए।',
    moneySettling:
      'आंशिक रूप से निपटाया गया: आपके कुछ पैसे उसी तरीके में वापस आ रहे हैं जिससे आपने भुगतान किया था, बाकी {who} को जाते हैं।',
    moneyRefunding: '{amount} उसी तरीके में रिफ़ंड हो रहे हैं जिससे आपने भुगतान किया था।',
    moneyRefunded: '{amount} उसी तरीके में रिफ़ंड हो गए जिससे आपने भुगतान किया था।',
    moneyCancelled: 'इस बुकिंग के लिए कुछ भी नहीं चुकाया गया।',
    whenInWindow: 'इसकी अवधि में समय चुनना है',
    whenAfterDelivery: 'डिलीवरी के बाद समय चुनना है',
  },
  kn: {
    'status.pending_payment': 'ಪಾವತಿಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ',
    'status.unscheduled': 'ಪಾವತಿಸಲಾಗಿದೆ, ಡೆಲಿವರಿಯ ನಂತರ ಸಮಯ ಆರಿಸಬೇಕು',
    'status.paid': 'ಪಾವತಿಸಲಾಗಿದೆ, ವೃತ್ತಿಪರರನ್ನು ದೃಢೀಕರಿಸಲಾಗುತ್ತಿದೆ',
    'status.assigned': 'ದೃಢೀಕರಿಸಲು ವೃತ್ತಿಪರರನ್ನು ಕೇಳಲಾಗಿದೆ',
    'status.accepted': 'ವೃತ್ತಿಪರರು ದೃಢೀಕರಿಸಿದ್ದಾರೆ',
    'status.completed': 'ಮುಗಿದಿದೆ, ನಿಮ್ಮ ಅನುಮೋದನೆಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ',
    'status.issue': 'ಸಮಸ್ಯೆ ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ',
    'status.approved': 'ಅನುಮೋದಿಸಲಾಗಿದೆ, ಪಾವತಿ ಮಾಡಲಾಗುತ್ತಿದೆ',
    'status.settling': 'ಭಾಗಶಃ ಇತ್ಯರ್ಥವಾಗಿದೆ',
    'status.released': 'ವೃತ್ತಿಪರರಿಗೆ ಪಾವತಿಸಲಾಗಿದೆ',
    'status.refunding': 'ಮರುಪಾವತಿ ಆಗುತ್ತಿದೆ',
    'status.refunded': 'ನಿಮಗೆ ಮರುಪಾವತಿಸಲಾಗಿದೆ',
    'status.cancelled': 'ರದ್ದುಗೊಂಡಿದೆ',
    theProfessional: 'ವೃತ್ತಿಪರರು',
    moneyToPay: '{amount} ಪಾವತಿಸಬೇಕು. ಸಮಯವನ್ನು ನಿಮಗಾಗಿ 30 ನಿಮಿಷಗಳ ಕಾಲ ಕಾಯ್ದಿರಿಸಲಾಗಿದೆ.',
    moneyInstallation:
      'ಅಳವಡಿಕೆಗಾಗಿ {amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಇದು ವೃತ್ತಿಪರರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyInstallationShare:
      'ಅಳವಡಿಕೆಗಾಗಿ {amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಇದರಲ್ಲಿ {work} ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ವೃತ್ತಿಪರರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyHeld:
      'ಈ ಕೆಲಸಕ್ಕಾಗಿ {amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಇದು {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyHeldShare:
      'ಈ ಕೆಲಸಕ್ಕಾಗಿ {amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಇದರಲ್ಲಿ {work} ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyApprove: '{amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಅನುಮೋದಿಸಿ, ಇದು {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyApproveShare: '{amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಅನುಮೋದಿಸಿ, ಇದರಲ್ಲಿ {work} {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyApproveAuto:
      '{amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಅನುಮೋದಿಸಿ, ಇದು {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ; ನೀವು ಏನೂ ಮಾಡದಿದ್ದರೆ ಇದು {when} ರಂದು ಹೋಗುತ್ತದೆ.',
    moneyApproveShareAuto:
      '{amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಅನುಮೋದಿಸಿ, ಇದರಲ್ಲಿ {work} {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ; ನೀವು ಏನೂ ಮಾಡದಿದ್ದರೆ ಇದು {when} ರಂದು ಹೋಗುತ್ತದೆ.',
    moneyIssue:
      'ನಾವು ನಿಮ್ಮ ಸಮಸ್ಯೆಯನ್ನು ಪರಿಶೀಲಿಸುವವರೆಗೆ {amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಈ ನಡುವೆ ಏನನ್ನೂ ಪಾವತಿಸಲಾಗುವುದಿಲ್ಲ.',
    moneyApproved: '{work} ಅನುಮೋದಿಸಲಾಗಿದೆ, {who} ಅವರಿಗೆ ಹೋಗುತ್ತಿದೆ.',
    moneyReleased: '{who} ಅವರಿಗೆ {work} ಪಾವತಿಸಲಾಗಿದೆ.',
    moneyReleasedOn: '{when} ರಂದು {who} ಅವರಿಗೆ {work} ಪಾವತಿಸಲಾಗಿದೆ.',
    moneySettling:
      'ಭಾಗಶಃ ಇತ್ಯರ್ಥವಾಗಿದೆ: ನಿಮ್ಮ ಸ್ವಲ್ಪ ಹಣ ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ, ಉಳಿದದ್ದು {who} ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    moneyRefunding: '{amount} ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿ ಆಗುತ್ತಿದೆ.',
    moneyRefunded: '{amount} ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗಿದೆ.',
    moneyCancelled: 'ಈ ಬುಕಿಂಗ್‌ಗೆ ಏನನ್ನೂ ಪಾವತಿಸಿಲ್ಲ.',
    whenInWindow: 'ಇದರ ಅವಧಿಯಲ್ಲಿ ಸಮಯ ಆರಿಸಬೇಕು',
    whenAfterDelivery: 'ಡೆಲಿವರಿಯ ನಂತರ ಸಮಯ ಆರಿಸಬೇಕು',
  },
});
