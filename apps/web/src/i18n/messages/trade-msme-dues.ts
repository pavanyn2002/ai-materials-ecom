// A business's dues to its MSME suppliers (docs/design/msme-payments.md §6; FG-03): what is owed
// on their credit and by when, and what paying late means for the business's income tax
// (s.43B(h)) and interest (MSMED Act s.16), in plain words: general information, not tax advice.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const tradeMsmeDues = defineCatalogue('tradeMsmeDues', {
  en: {
    metaTitle: 'MSME dues',
    eyebrow: 'Your business',
    title: 'What you owe MSME suppliers',
    lede: 'Orders {business} bought on the credit of suppliers registered as MSMEs, delivered and not yet paid. Pay each supplier directly; {brand} does not collect or lend this money.',
    backToCredit: 'Supplier credit',
    lateTitle: 'Past the day the law allows',
    toPayTitle: 'Still to pay',
    emptyTitle: 'Nothing owed to MSME suppliers',
    emptyText: 'Orders on an MSME supplier’s credit show here once delivered, until they are paid.',
    'fig.owed': 'Owed to MSME suppliers',
    'fig.late': 'Past their day',
    'fig.count': 'Orders',
    'line.due': 'Pay by {dueOn}',
    'line.dueToday': 'Pay today, {dueOn}',
    'line.overdue': '{days} days past {dueOn}',
    'line.disputed': 'Disputed: not due until settled (was due {dueOn})',
    order: 'Order {order}',
    terms: 'Delivered {deliveredOn}; {days} days to pay',
    termsWritten: 'Delivered {deliveredOn}; {days} days agreed in writing',
    udyam: 'Udyam {number}',
    'tax.in_time':
      'Paid by {dueOn}, it is an expense of {year} in your income tax, the year you bought it.',
    'tax.late':
      'Paid by {yearEnd}, it can still be an expense of {year}. Interest may be owed to the supplier.',
    'tax.moved':
      'Not paid by the end of {year}: it is no expense of that year, only of the year you pay it. Interest may be owed to the supplier.',
    explainTitle: 'Why the day matters',
    explainLaw:
      'Under the MSMED Act, a buyer pays a micro or small supplier within the days agreed in writing, never more than 45 days after accepting the goods, or within 15 days when nothing is agreed in writing.',
    explainTax:
      'Under section 43B(h) of the Income-tax Act, an amount paid to such a supplier later than that is an expense only of the year it is actually paid, not of the year you bought the goods. Paying late in the same financial year keeps it in that year; still unpaid on 31 March, it moves to the year you pay.',
    explainInterest:
      'A supplier paid late may charge compound interest at three times the RBI bank rate, and that interest is not an expense for your income tax either.',
    explainNote: 'This is general information, not tax advice. Ask your accountant.',
    listLabel: 'MSME dues',
  },
  hi: {
    metaTitle: 'MSME बकाया',
    eyebrow: 'आपका व्यवसाय',
    title: 'MSME आपूर्तिकर्ताओं का आपका बकाया',
    lede: 'MSME के रूप में पंजीकृत आपूर्तिकर्ताओं की उधारी पर {business} के खरीदे ऑर्डर, जो डिलीवर हो चुके हैं पर अभी चुकाए नहीं गए। हर आपूर्तिकर्ता को सीधे भुगतान करें; {brand} यह पैसा न लेता है, न उधार देता है।',
    backToCredit: 'आपूर्तिकर्ता क्रेडिट',
    lateTitle: 'कानून में दी गई तिथि निकल चुकी',
    toPayTitle: 'अभी चुकाना है',
    emptyTitle: 'MSME आपूर्तिकर्ताओं का कोई बकाया नहीं',
    emptyText:
      'MSME आपूर्तिकर्ता की उधारी पर ऑर्डर डिलीवर होने के बाद चुकाए जाने तक यहाँ दिखते हैं।',
    'fig.owed': 'MSME आपूर्तिकर्ताओं का बकाया',
    'fig.late': 'तिथि निकल चुकी',
    'fig.count': 'ऑर्डर',
    'line.due': '{dueOn} तक चुकाएँ',
    'line.dueToday': 'आज, {dueOn} को चुकाएँ',
    'line.overdue': '{dueOn} से {days} दिन ऊपर',
    'line.disputed': 'विवादित: निपटारे तक देय नहीं (देय तिथि {dueOn} थी)',
    order: 'ऑर्डर {order}',
    terms: '{deliveredOn} को डिलीवर; भुगतान के {days} दिन',
    termsWritten: '{deliveredOn} को डिलीवर; लिखित रूप में तय {days} दिन',
    udyam: 'उद्यम {number}',
    'tax.in_time':
      '{dueOn} तक चुकाने पर यह आपके आयकर में {year} का खर्च है, जिस वर्ष आपने इसे खरीदा।',
    'tax.late':
      '{yearEnd} तक चुकाने पर यह अब भी {year} का खर्च हो सकता है। आपूर्तिकर्ता को ब्याज देना पड़ सकता है।',
    'tax.moved':
      '{year} के अंत तक नहीं चुकाया गया: यह उस वर्ष का खर्च नहीं, केवल भुगतान वाले वर्ष का है। आपूर्तिकर्ता को ब्याज देना पड़ सकता है।',
    explainTitle: 'तिथि क्यों मायने रखती है',
    explainLaw:
      'MSMED अधिनियम के तहत खरीदार सूक्ष्म या लघु आपूर्तिकर्ता को लिखित रूप में तय दिनों के भीतर भुगतान करता है, जो माल स्वीकार करने के 45 दिन से अधिक नहीं हो सकते; लिखित में कुछ तय न हो तो 15 दिनों के भीतर।',
    explainTax:
      'आयकर अधिनियम की धारा 43B(h) के तहत ऐसे आपूर्तिकर्ता को इससे देर से चुकाई गई राशि केवल उसी वर्ष का खर्च है जिसमें वास्तव में भुगतान हो, न कि खरीद के वर्ष का। उसी वित्त वर्ष में देर से चुकाने पर वह उसी वर्ष में रहती है; 31 मार्च तक बकाया रहने पर वह भुगतान वाले वर्ष में चली जाती है।',
    explainInterest:
      'देर से भुगतान पाने वाला आपूर्तिकर्ता RBI बैंक दर के तीन गुना पर चक्रवृद्धि ब्याज ले सकता है, और वह ब्याज भी आपके आयकर में खर्च नहीं है।',
    explainNote: 'यह सामान्य जानकारी है, कर सलाह नहीं। अपने लेखाकार से पूछें।',
    listLabel: 'MSME बकाया',
  },
  kn: {
    metaTitle: 'MSME ಬಾಕಿಗಳು',
    eyebrow: 'ನಿಮ್ಮ ವ್ಯವಹಾರ',
    title: 'MSME ಪೂರೈಕೆದಾರರಿಗೆ ನೀವು ನೀಡಬೇಕಾದ್ದು',
    lede: 'MSME ಆಗಿ ನೋಂದಾಯಿತ ಪೂರೈಕೆದಾರರ ಉದ್ರಿಯ ಮೇಲೆ {business} ಖರೀದಿಸಿದ, ತಲುಪಿಸಲಾದ ಆದರೆ ಇನ್ನೂ ಪಾವತಿಸದ ಆರ್ಡರ್‌ಗಳು. ಪ್ರತಿ ಪೂರೈಕೆದಾರರಿಗೆ ನೇರವಾಗಿ ಪಾವತಿಸಿ; {brand} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.',
    backToCredit: 'ಪೂರೈಕೆದಾರರ ಕ್ರೆಡಿಟ್',
    lateTitle: 'ಕಾನೂನು ಅನುಮತಿಸುವ ದಿನ ಕಳೆದಿದೆ',
    toPayTitle: 'ಇನ್ನೂ ಪಾವತಿಸಬೇಕು',
    emptyTitle: 'MSME ಪೂರೈಕೆದಾರರಿಗೆ ಏನೂ ಬಾಕಿ ಇಲ್ಲ',
    emptyText:
      'MSME ಪೂರೈಕೆದಾರರ ಉದ್ರಿಯ ಮೇಲಿನ ಆರ್ಡರ್‌ಗಳು ತಲುಪಿದ ನಂತರ, ಪಾವತಿಸುವವರೆಗೆ ಇಲ್ಲಿ ಕಾಣುತ್ತವೆ.',
    'fig.owed': 'MSME ಪೂರೈಕೆದಾರರಿಗೆ ಬಾಕಿ',
    'fig.late': 'ದಿನ ಕಳೆದದ್ದು',
    'fig.count': 'ಆರ್ಡರ್‌ಗಳು',
    'line.due': '{dueOn} ರೊಳಗೆ ಪಾವತಿಸಿ',
    'line.dueToday': 'ಇಂದು, {dueOn} ರಂದು ಪಾವತಿಸಿ',
    'line.overdue': '{dueOn} ಕಳೆದು {days} ದಿನಗಳು',
    'line.disputed': 'ವಿವಾದದಲ್ಲಿದೆ: ಇತ್ಯರ್ಥವಾಗುವವರೆಗೆ ಬಾಕಿಯಲ್ಲ (ಪಾವತಿ ದಿನ {dueOn} ಆಗಿತ್ತು)',
    order: 'ಆರ್ಡರ್ {order}',
    terms: '{deliveredOn} ರಂದು ತಲುಪಿದೆ; ಪಾವತಿಗೆ {days} ದಿನಗಳು',
    termsWritten: '{deliveredOn} ರಂದು ತಲುಪಿದೆ; ಲಿಖಿತವಾಗಿ ಒಪ್ಪಿದ {days} ದಿನಗಳು',
    udyam: 'ಉದ್ಯಮ್ {number}',
    'tax.in_time':
      '{dueOn} ರೊಳಗೆ ಪಾವತಿಸಿದರೆ, ಇದು ನಿಮ್ಮ ಆದಾಯ ತೆರಿಗೆಯಲ್ಲಿ ನೀವು ಖರೀದಿಸಿದ ವರ್ಷವಾದ {year} ರ ವೆಚ್ಚ.',
    'tax.late':
      '{yearEnd} ರೊಳಗೆ ಪಾವತಿಸಿದರೆ, ಇದು ಇನ್ನೂ {year} ರ ವೆಚ್ಚವಾಗಬಹುದು. ಪೂರೈಕೆದಾರರಿಗೆ ಬಡ್ಡಿ ಕೊಡಬೇಕಾಗಬಹುದು.',
    'tax.moved':
      '{year} ಮುಗಿಯುವಾಗ ಪಾವತಿಸಿಲ್ಲ: ಇದು ಆ ವರ್ಷದ ವೆಚ್ಚವಲ್ಲ, ನೀವು ಪಾವತಿಸುವ ವರ್ಷದ್ದು ಮಾತ್ರ. ಪೂರೈಕೆದಾರರಿಗೆ ಬಡ್ಡಿ ಕೊಡಬೇಕಾಗಬಹುದು.',
    explainTitle: 'ದಿನ ಏಕೆ ಮುಖ್ಯ',
    explainLaw:
      'MSMED ಕಾಯ್ದೆಯಡಿ ಖರೀದಿದಾರರು ಸೂಕ್ಷ್ಮ ಅಥವಾ ಸಣ್ಣ ಪೂರೈಕೆದಾರರಿಗೆ ಲಿಖಿತವಾಗಿ ಒಪ್ಪಿದ ದಿನಗಳೊಳಗೆ ಪಾವತಿಸುತ್ತಾರೆ, ಅದು ಸರಕು ಸ್ವೀಕರಿಸಿದ 45 ದಿನಗಳನ್ನು ಮೀರಬಾರದು; ಲಿಖಿತವಾಗಿ ಏನೂ ಒಪ್ಪದಿದ್ದರೆ 15 ದಿನಗಳೊಳಗೆ.',
    explainTax:
      'ಆದಾಯ ತೆರಿಗೆ ಕಾಯ್ದೆಯ ಸೆಕ್ಷನ್ 43B(h) ಅಡಿ, ಅಂತಹ ಪೂರೈಕೆದಾರರಿಗೆ ಇದಕ್ಕಿಂತ ತಡವಾಗಿ ಪಾವತಿಸಿದ ಮೊತ್ತವು ನಿಜವಾಗಿ ಪಾವತಿಸಿದ ವರ್ಷದ ವೆಚ್ಚ ಮಾತ್ರ, ಖರೀದಿಸಿದ ವರ್ಷದ್ದಲ್ಲ. ಅದೇ ಹಣಕಾಸು ವರ್ಷದಲ್ಲಿ ತಡವಾಗಿ ಪಾವತಿಸಿದರೆ ಅದು ಅದೇ ವರ್ಷದಲ್ಲಿ ಉಳಿಯುತ್ತದೆ; 31 ಮಾರ್ಚ್‌ಗೆ ಬಾಕಿ ಇದ್ದರೆ, ಪಾವತಿಸುವ ವರ್ಷಕ್ಕೆ ಹೋಗುತ್ತದೆ.',
    explainInterest:
      'ತಡವಾಗಿ ಪಾವತಿ ಪಡೆದ ಪೂರೈಕೆದಾರರು RBI ಬ್ಯಾಂಕ್ ದರದ ಮೂರು ಪಟ್ಟು ಚಕ್ರಬಡ್ಡಿ ವಿಧಿಸಬಹುದು, ಮತ್ತು ಆ ಬಡ್ಡಿಯೂ ನಿಮ್ಮ ಆದಾಯ ತೆರಿಗೆಯಲ್ಲಿ ವೆಚ್ಚವಲ್ಲ.',
    explainNote: 'ಇದು ಸಾಮಾನ್ಯ ಮಾಹಿತಿ, ತೆರಿಗೆ ಸಲಹೆಯಲ್ಲ. ನಿಮ್ಮ ಲೆಕ್ಕಿಗರನ್ನು ಕೇಳಿ.',
    listLabel: 'MSME ಬಾಕಿಗಳು',
  },
});
