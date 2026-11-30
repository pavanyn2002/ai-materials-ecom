// A seller's price increase on an invoiced part, for the buyer (docs/design/gst-documents.md §3;
// FG-05): why, its lines and amount, where it stands, paying it into the order or declining it,
// and the seller's debit note once issued. Hindi and Kannada: machine drafts for the owner's
// translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountDebitNotes = defineCatalogue('accountDebitNotes', {
  en: {
    title: 'Price increase',
    intro:
      'The seller has raised the price of goods already invoiced. Pay the increase into this order and the seller issues a debit note against its invoice; decline it and the order stays at the price you paid.',
    reason: 'The seller’s reason: “{reason}”',
    lineItem: '{description}: {taxable} more, with {gst} GST',
    amount: 'Increase with GST',
    stateProposed: 'Waiting for you to pay or decline',
    stateAccepted: 'Your payment is open until {when}',
    statePaid: 'Paid; the seller’s debit note is being issued',
    stateIssued: 'Paid; debit note {number}',
    stateDeclined: 'You declined it',
    stateWithdrawn: 'The seller withdrew it',
    stateLapsed: 'Ended with the order: nothing more to pay',
    stateVoided: 'Cancelled by our team: your payment for it is coming back to you',
    pay: 'Pay the increase of {amount}',
    declineSummary: 'Decline this increase',
    declineHint:
      'The seller keeps the order at the price you paid; ask our support if you disagree.',
    decline: 'Decline the increase',
  },
  hi: {
    title: 'मूल्य वृद्धि',
    intro:
      'विक्रेता ने पहले से चालान किए गए सामान की कीमत बढ़ाई है। वृद्धि इस ऑर्डर में चुकाएँ तो विक्रेता अपने चालान पर डेबिट नोट जारी करेगा; अस्वीकार करें तो ऑर्डर उसी कीमत पर रहेगा जो आपने चुकाई।',
    reason: 'विक्रेता का कारण: “{reason}”',
    lineItem: '{description}: {taxable} अधिक, {gst} जीएसटी के साथ',
    amount: 'जीएसटी सहित वृद्धि',
    stateProposed: 'आपके चुकाने या अस्वीकार करने का इंतज़ार',
    stateAccepted: 'आपका भुगतान {when} तक खुला है',
    statePaid: 'चुकाया गया; विक्रेता का डेबिट नोट जारी हो रहा है',
    stateIssued: 'चुकाया गया; डेबिट नोट {number}',
    stateDeclined: 'आपने इसे अस्वीकार किया',
    stateWithdrawn: 'विक्रेता ने इसे वापस ले लिया',
    stateLapsed: 'ऑर्डर के साथ समाप्त: और कुछ नहीं चुकाना',
    stateVoided: 'हमारी टीम ने रद्द किया: इसका आपका भुगतान आपको लौटाया जा रहा है',
    pay: '{amount} की वृद्धि चुकाएँ',
    declineSummary: 'यह वृद्धि अस्वीकार करें',
    declineHint:
      'विक्रेता ऑर्डर को आपकी चुकाई कीमत पर रखता है; असहमत हों तो हमारी सहायता से पूछें।',
    decline: 'वृद्धि अस्वीकार करें',
  },
  kn: {
    title: 'ಬೆಲೆ ಏರಿಕೆ',
    intro:
      'ಈಗಾಗಲೇ ಇನ್‌ವಾಯ್ಸ್ ಮಾಡಿದ ಸರಕಿನ ಬೆಲೆಯನ್ನು ಮಾರಾಟಗಾರರು ಹೆಚ್ಚಿಸಿದ್ದಾರೆ. ಏರಿಕೆಯನ್ನು ಈ ಆರ್ಡರ್‌ಗೆ ಪಾವತಿಸಿದರೆ ಮಾರಾಟಗಾರರು ತಮ್ಮ ಇನ್‌ವಾಯ್ಸ್ ವಿರುದ್ಧ ಡೆಬಿಟ್ ನೋಟ್ ನೀಡುತ್ತಾರೆ; ನಿರಾಕರಿಸಿದರೆ ಆರ್ಡರ್ ನೀವು ಪಾವತಿಸಿದ ಬೆಲೆಯಲ್ಲೇ ಇರುತ್ತದೆ.',
    reason: 'ಮಾರಾಟಗಾರರ ಕಾರಣ: “{reason}”',
    lineItem: '{description}: {taxable} ಹೆಚ್ಚು, {gst} ಜಿಎಸ್‌ಟಿ ಸಹಿತ',
    amount: 'ಜಿಎಸ್‌ಟಿ ಸಹಿತ ಏರಿಕೆ',
    stateProposed: 'ನೀವು ಪಾವತಿಸಲು ಅಥವಾ ನಿರಾಕರಿಸಲು ಕಾಯುತ್ತಿದೆ',
    stateAccepted: 'ನಿಮ್ಮ ಪಾವತಿ {when} ವರೆಗೆ ತೆರೆದಿದೆ',
    statePaid: 'ಪಾವತಿಸಲಾಗಿದೆ; ಮಾರಾಟಗಾರರ ಡೆಬಿಟ್ ನೋಟ್ ನೀಡಲಾಗುತ್ತಿದೆ',
    stateIssued: 'ಪಾವತಿಸಲಾಗಿದೆ; ಡೆಬಿಟ್ ನೋಟ್ {number}',
    stateDeclined: 'ನೀವು ಇದನ್ನು ನಿರಾಕರಿಸಿದ್ದೀರಿ',
    stateWithdrawn: 'ಮಾರಾಟಗಾರರು ಇದನ್ನು ಹಿಂಪಡೆದಿದ್ದಾರೆ',
    stateLapsed: 'ಆರ್ಡರ್‌ನೊಂದಿಗೆ ಮುಗಿದಿದೆ: ಇನ್ನೇನೂ ಪಾವತಿಸಬೇಕಿಲ್ಲ',
    stateVoided: 'ನಮ್ಮ ತಂಡ ರದ್ದುಗೊಳಿಸಿದೆ: ಇದಕ್ಕಾಗಿ ನಿಮ್ಮ ಪಾವತಿ ನಿಮಗೆ ಹಿಂತಿರುಗುತ್ತಿದೆ',
    pay: '{amount} ಏರಿಕೆಯನ್ನು ಪಾವತಿಸಿ',
    declineSummary: 'ಈ ಏರಿಕೆಯನ್ನು ನಿರಾಕರಿಸಿ',
    declineHint:
      'ಮಾರಾಟಗಾರರು ಆರ್ಡರ್ ಅನ್ನು ನೀವು ಪಾವತಿಸಿದ ಬೆಲೆಯಲ್ಲೇ ಇಡುತ್ತಾರೆ; ಒಪ್ಪದಿದ್ದರೆ ನಮ್ಮ ಸಹಾಯವನ್ನು ಕೇಳಿ.',
    decline: 'ಏರಿಕೆಯನ್ನು ನಿರಾಕರಿಸಿ',
  },
});
