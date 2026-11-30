// A paid site inspection (docs/design/inspection-fees.md; TF-13): the terms on the request form
// and the fee on the project home, shown before anything is paid (no drip pricing).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsInspectionFee = defineCatalogue('projectsInspectionFee', {
  en: {
    title: 'Site inspection fee',
    free: 'The site inspection for this service is free.',
    amount: '{amount}, GST included ({gst} GST at {rate}%).',
    covers: 'What it covers: {covers}',
    refundFree: 'Cancel at least {hours} hours before the visit and all of it comes back.',
    refundLate: 'Cancel later, before the visit starts, and {share}% of it comes back.',
    refundUntilStart:
      'Cancel any time before the visit starts and all of it comes back: there is no cancellation charge.',
    refundStarted: 'Once the visit has started it is not refunded.',
    refundOurs: 'If we or the contractor cancel, all of it comes back.',
    creditMilestones:
      'Once the inspection is done, it is taken off your milestone payments if you go ahead.',
    creditNone: 'It is not taken off the price of the work.',
    requestNote:
      'Nothing is charged now: you pay it from your project page, and we hold it until the inspection is done.',
    'status.unpaid': 'Not paid yet.',
    'status.paying': 'Your payment is open.',
    'status.held': 'Paid. We hold it until the inspection is done.',
    'status.earned': 'Inspection done. Your tax invoice from us is in your project files.',
    'status.credited': 'Inspection done, and all of it taken off your milestone payments.',
    'status.refund_due': 'A refund of {amount} is on its way.',
    'status.refunding': 'A refund of {amount} is on its way.',
    'status.refunded': '{amount} refunded.',
    'status.waived': 'Waived: there is nothing to pay.',
    'status.void': 'Not charged: the project ended before it was paid.',
    creditedSoFar: '{amount} taken off your milestone payments so far.',
    pay: 'Pay {amount}',
    payHint: 'Paying now holds the money safely; it is ours only once the inspection is done.',
  },
  hi: {
    title: 'साइट निरीक्षण शुल्क',
    free: 'इस सेवा के लिए साइट निरीक्षण मुफ़्त है।',
    amount: '{amount}, GST सहित ({rate}% पर {gst} GST)।',
    covers: 'इसमें शामिल है: {covers}',
    refundFree: 'विज़िट से कम से कम {hours} घंटे पहले रद्द करें तो पूरी राशि वापस मिलती है।',
    refundLate: 'उसके बाद, विज़िट शुरू होने से पहले रद्द करें तो {share}% वापस मिलता है।',
    refundUntilStart:
      'विज़िट शुरू होने से पहले कभी भी रद्द करें तो पूरी राशि वापस मिलती है: कोई रद्दीकरण शुल्क नहीं है।',
    refundStarted: 'विज़िट शुरू होने के बाद यह वापस नहीं होता।',
    refundOurs: 'अगर हम या ठेकेदार रद्द करें, तो पूरी राशि वापस मिलती है।',
    creditMilestones:
      'निरीक्षण हो जाने के बाद, आगे बढ़ने पर यह आपके माइलस्टोन भुगतानों से घटा दिया जाता है।',
    creditNone: 'यह काम की कीमत से नहीं घटाया जाता।',
    requestNote:
      'अभी कुछ नहीं लिया जाता: आप इसे अपने प्रोजेक्ट पेज से चुकाते हैं, और निरीक्षण होने तक हम इसे सुरक्षित रखते हैं।',
    'status.unpaid': 'अभी चुकाया नहीं गया।',
    'status.paying': 'आपका भुगतान खुला है।',
    'status.held': 'चुका दिया गया। निरीक्षण होने तक हम इसे सुरक्षित रखते हैं।',
    'status.earned': 'निरीक्षण हो गया। हमारा टैक्स इनवॉइस आपकी प्रोजेक्ट फ़ाइलों में है।',
    'status.credited': 'निरीक्षण हो गया, और पूरी राशि आपके माइलस्टोन भुगतानों से घटा दी गई।',
    'status.refund_due': '{amount} का रिफ़ंड आ रहा है।',
    'status.refunding': '{amount} का रिफ़ंड आ रहा है।',
    'status.refunded': '{amount} वापस किए गए।',
    'status.waived': 'माफ़ किया गया: कुछ चुकाना नहीं है।',
    'status.void': 'नहीं लिया गया: भुगतान से पहले प्रोजेक्ट समाप्त हो गया।',
    creditedSoFar: 'अब तक {amount} आपके माइलस्टोन भुगतानों से घटाए गए।',
    pay: '{amount} चुकाएँ',
    payHint: 'अभी चुकाने पर राशि सुरक्षित रहती है; निरीक्षण होने पर ही यह हमारी होती है।',
  },
  kn: {
    title: 'ಸೈಟ್ ಪರಿಶೀಲನಾ ಶುಲ್ಕ',
    free: 'ಈ ಸೇವೆಗೆ ಸೈಟ್ ಪರಿಶೀಲನೆ ಉಚಿತ.',
    amount: '{amount}, GST ಸೇರಿ ({rate}% ದರದಲ್ಲಿ {gst} GST).',
    covers: 'ಇದರಲ್ಲಿ ಸೇರಿದೆ: {covers}',
    refundFree: 'ಭೇಟಿಗೆ ಕನಿಷ್ಠ {hours} ಗಂಟೆ ಮುಂಚೆ ರದ್ದು ಮಾಡಿದರೆ ಪೂರ್ತಿ ಮೊತ್ತ ವಾಪಸ್ ಬರುತ್ತದೆ.',
    refundLate: 'ನಂತರ, ಭೇಟಿ ಆರಂಭವಾಗುವ ಮೊದಲು ರದ್ದು ಮಾಡಿದರೆ {share}% ವಾಪಸ್ ಬರುತ್ತದೆ.',
    refundUntilStart:
      'ಭೇಟಿ ಆರಂಭವಾಗುವ ಮೊದಲು ಯಾವಾಗ ರದ್ದು ಮಾಡಿದರೂ ಪೂರ್ತಿ ಮೊತ್ತ ವಾಪಸ್ ಬರುತ್ತದೆ: ರದ್ದತಿ ಶುಲ್ಕ ಇಲ್ಲ.',
    refundStarted: 'ಭೇಟಿ ಆರಂಭವಾದ ನಂತರ ಇದು ವಾಪಸ್ ಆಗುವುದಿಲ್ಲ.',
    refundOurs: 'ನಾವು ಅಥವಾ ಗುತ್ತಿಗೆದಾರರು ರದ್ದು ಮಾಡಿದರೆ ಪೂರ್ತಿ ಮೊತ್ತ ವಾಪಸ್ ಬರುತ್ತದೆ.',
    creditMilestones:
      'ಪರಿಶೀಲನೆ ಮುಗಿದ ನಂತರ, ನೀವು ಮುಂದುವರಿದರೆ ಇದನ್ನು ನಿಮ್ಮ ಮೈಲ್‌ಸ್ಟೋನ್ ಪಾವತಿಗಳಿಂದ ಕಡಿತ ಮಾಡಲಾಗುತ್ತದೆ.',
    creditNone: 'ಇದನ್ನು ಕೆಲಸದ ಬೆಲೆಯಿಂದ ಕಡಿತ ಮಾಡುವುದಿಲ್ಲ.',
    requestNote:
      'ಈಗ ಏನೂ ಪಡೆಯುವುದಿಲ್ಲ: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪುಟದಿಂದ ಪಾವತಿಸುತ್ತೀರಿ, ಮತ್ತು ಪರಿಶೀಲನೆ ಮುಗಿಯುವವರೆಗೆ ನಾವು ಅದನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡುತ್ತೇವೆ.',
    'status.unpaid': 'ಇನ್ನೂ ಪಾವತಿಸಿಲ್ಲ.',
    'status.paying': 'ನಿಮ್ಮ ಪಾವತಿ ತೆರೆದಿದೆ.',
    'status.held': 'ಪಾವತಿಸಲಾಗಿದೆ. ಪರಿಶೀಲನೆ ಮುಗಿಯುವವರೆಗೆ ನಾವು ಅದನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡುತ್ತೇವೆ.',
    'status.earned': 'ಪರಿಶೀಲನೆ ಮುಗಿದಿದೆ. ನಮ್ಮ ತೆರಿಗೆ ಇನ್‌ವಾಯ್ಸ್ ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಫೈಲ್‌ಗಳಲ್ಲಿದೆ.',
    'status.credited':
      'ಪರಿಶೀಲನೆ ಮುಗಿದಿದೆ, ಮತ್ತು ಪೂರ್ತಿ ಮೊತ್ತವನ್ನು ನಿಮ್ಮ ಮೈಲ್‌ಸ್ಟೋನ್ ಪಾವತಿಗಳಿಂದ ಕಡಿತ ಮಾಡಲಾಗಿದೆ.',
    'status.refund_due': '{amount} ರೀಫಂಡ್ ಬರುತ್ತಿದೆ.',
    'status.refunding': '{amount} ರೀಫಂಡ್ ಬರುತ್ತಿದೆ.',
    'status.refunded': '{amount} ವಾಪಸ್ ನೀಡಲಾಗಿದೆ.',
    'status.waived': 'ಮನ್ನಾ ಮಾಡಲಾಗಿದೆ: ಏನೂ ಪಾವತಿಸಬೇಕಿಲ್ಲ.',
    'status.void': 'ಪಡೆದಿಲ್ಲ: ಪಾವತಿಗೆ ಮೊದಲೇ ಪ್ರಾಜೆಕ್ಟ್ ಮುಗಿಯಿತು.',
    creditedSoFar: 'ಇಲ್ಲಿಯವರೆಗೆ {amount} ನಿಮ್ಮ ಮೈಲ್‌ಸ್ಟೋನ್ ಪಾವತಿಗಳಿಂದ ಕಡಿತ ಮಾಡಲಾಗಿದೆ.',
    pay: '{amount} ಪಾವತಿಸಿ',
    payHint: 'ಈಗ ಪಾವತಿಸಿದರೆ ಹಣ ಸುರಕ್ಷಿತವಾಗಿರುತ್ತದೆ; ಪರಿಶೀಲನೆ ಮುಗಿದ ನಂತರವೇ ಅದು ನಮ್ಮದಾಗುತ್ತದೆ.',
  },
});
