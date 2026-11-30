// A supplier's performance over a business's own orders with it (docs/design/
// supplier-statements.md S8, S9; plan TD-18): eight figures from the orders' records, each
// with its counts and what was left out, "not enough history" said plainly, and no overall score.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountSupplierPerformance = defineCatalogue('accountSupplierPerformance', {
  en: {
    title: 'This supplier with you',
    lede: 'Worked out from your own orders with this supplier: the dates promised, what your sites received, returns, claims and invoices. Only your orders are counted, and there is no overall score.',
    link: 'This supplier with you',
    backLabel: 'Your purchases',
    windowLine: '{orders} of your orders, paid from {from} to {to}.',
    minSample: 'A figure shows a rate once it has {n} orders.',
    metricOnTime: 'Delivered on time',
    metricInFull: 'Delivered in full',
    metricAcceptResponse: 'Time to accept your order',
    metricCancellations: 'Orders the supplier cancelled',
    metricShortages: 'Units short',
    metricQualityRejections: 'Units rejected for quality',
    metricDisputeResolution: 'Time to settle a dispute',
    metricInvoiceMatch: 'Invoices that did not match',
    formulaOnTime:
      'Orders delivered on or before the date first promised, of orders with a promised date that were delivered or whose date has passed. A later date the supplier reports does not move it.',
    formulaInFull: 'Units your site accepted, of units ordered, on orders with a receipt recorded.',
    formulaAcceptResponse: 'The middle time from your payment to the supplier accepting the order.',
    formulaCancellations:
      'Orders the supplier cancelled or never accepted in time, of all your paid orders.',
    formulaShortages:
      'Units found short at receipt or never sent, of units ordered, on orders with a receipt or a closure.',
    formulaQualityRejections:
      'Units damaged, rejected or returned for a fault, of units ordered on orders with a receipt.',
    formulaDisputeResolution:
      'The middle time from a claim or a dispute about the goods being opened to its decision.',
    formulaInvoiceMatch:
      'Orders whose invoice, purchase order and receipt disagree, of orders that were matched.',
    valueShare: '{value}%',
    valueHours: '{value} hours',
    valueDays: '{value} days',
    notEnough: 'Not enough history yet: {have} of {need} orders.',
    nothing: 'Nothing to measure yet.',
    countsOrders: '{numerator} of {denominator} orders; {sample} orders counted.',
    countsUnits: '{numerator} of {denominator} units; {sample} orders counted.',
    countsHours: '{sample} orders counted; {timed} timed, {waiting} unanswered or still open.',
    leftOut: 'Left out: {list}.',
    leftOutItem: '{n} with {why}',
    whyNoPromise: 'no promised date',
    whyPromiseNotDue: 'a promised date not yet reached',
    whyAwaitingBalance: 'held for the balance payment',
    whyCancelledByBuyer: 'your own cancellation',
    whyCancelled: 'a cancellation before acceptance was due',
    whyNotAccepted: 'no acceptance yet',
    whyNoReceipt: 'no receipt recorded',
    whyNoDispute: 'no dispute',
    whyStillOpen: 'a dispute still open',
    whyNotMatched: 'no match yet',
    whyCorrected: 'a correction the platform’s team accepted',
  },
  hi: {
    title: 'आपके साथ यह आपूर्तिकर्ता',
    lede: 'इस आपूर्तिकर्ता के साथ आपके अपने ऑर्डरों से निकाला गया: वादा की गई तारीखें, आपकी साइटों पर जो मिला, वापसी, दावे और चालान। केवल आपके ऑर्डर गिने जाते हैं, और कोई समग्र अंक नहीं है।',
    link: 'आपके साथ यह आपूर्तिकर्ता',
    backLabel: 'आपकी खरीदारी',
    windowLine: 'आपके {orders} ऑर्डर, {from} से {to} तक भुगतान किए गए।',
    minSample: 'कोई आंकड़ा {n} ऑर्डर होने पर ही दर दिखाता है।',
    metricOnTime: 'समय पर पहुंचाया',
    metricInFull: 'पूरा पहुंचाया',
    metricAcceptResponse: 'आपका ऑर्डर स्वीकार करने का समय',
    metricCancellations: 'आपूर्तिकर्ता द्वारा रद्द किए गए ऑर्डर',
    metricShortages: 'कम मिली इकाइयां',
    metricQualityRejections: 'गुणवत्ता के कारण अस्वीकृत इकाइयां',
    metricDisputeResolution: 'विवाद निपटाने का समय',
    metricInvoiceMatch: 'चालान जो मेल नहीं खाए',
    formulaOnTime:
      'पहली बार वादा की गई तारीख तक पहुंचाए गए ऑर्डर, उन ऑर्डरों में से जिनकी वादा की गई तारीख थी और जो पहुंच गए या जिनकी तारीख निकल गई। आपूर्तिकर्ता की बाद में बताई तारीख इसे नहीं बदलती।',
    formulaInFull:
      'आपकी साइट द्वारा स्वीकार की गई इकाइयां, ऑर्डर की गई इकाइयों में से, उन ऑर्डरों पर जिनकी रसीद दर्ज है।',
    formulaAcceptResponse: 'आपके भुगतान से आपूर्तिकर्ता के ऑर्डर स्वीकार करने तक का मध्य समय।',
    formulaCancellations:
      'आपूर्तिकर्ता द्वारा रद्द किए गए या समय पर स्वीकार न किए गए ऑर्डर, आपके सभी भुगतान किए गए ऑर्डरों में से।',
    formulaShortages:
      'रसीद पर कम मिली या कभी न भेजी गई इकाइयां, ऑर्डर की गई इकाइयों में से, उन ऑर्डरों पर जिनकी रसीद या समापन दर्ज है।',
    formulaQualityRejections:
      'क्षतिग्रस्त, अस्वीकृत या खराबी के कारण लौटाई गई इकाइयां, रसीद वाले ऑर्डरों की ऑर्डर की गई इकाइयों में से।',
    formulaDisputeResolution: 'माल के बारे में दावा या विवाद खुलने से उसके निर्णय तक का मध्य समय।',
    formulaInvoiceMatch:
      'वे ऑर्डर जिनका चालान, खरीद आदेश और रसीद मेल नहीं खाते, मिलान किए गए ऑर्डरों में से।',
    valueShare: '{value}%',
    valueHours: '{value} घंटे',
    valueDays: '{value} दिन',
    notEnough: 'अभी पर्याप्त इतिहास नहीं: {need} में से {have} ऑर्डर।',
    nothing: 'अभी मापने के लिए कुछ नहीं।',
    countsOrders: '{denominator} में से {numerator} ऑर्डर; {sample} ऑर्डर गिने गए।',
    countsUnits: '{denominator} में से {numerator} इकाइयां; {sample} ऑर्डर गिने गए।',
    countsHours:
      '{sample} ऑर्डर गिने गए; {timed} का समय मापा गया, {waiting} अनुत्तरित या अभी खुले।',
    leftOut: 'छोड़े गए: {list}।',
    leftOutItem: '{n} जिनमें {why}',
    whyNoPromise: 'कोई वादा की गई तारीख नहीं',
    whyPromiseNotDue: 'वादा की गई तारीख अभी नहीं आई',
    whyAwaitingBalance: 'शेष भुगतान के लिए रोका गया',
    whyCancelledByBuyer: 'आपका अपना रद्दीकरण',
    whyCancelled: 'स्वीकृति की समय सीमा से पहले रद्दीकरण',
    whyNotAccepted: 'अभी स्वीकृति नहीं',
    whyNoReceipt: 'कोई रसीद दर्ज नहीं',
    whyNoDispute: 'कोई विवाद नहीं',
    whyStillOpen: 'विवाद अभी खुला',
    whyNotMatched: 'अभी मिलान नहीं',
    whyCorrected: 'प्लेटफ़ॉर्म की टीम द्वारा स्वीकार किया गया सुधार',
  },
  kn: {
    title: 'ನಿಮ್ಮೊಂದಿಗೆ ಈ ಪೂರೈಕೆದಾರ',
    lede: 'ಈ ಪೂರೈಕೆದಾರರೊಂದಿಗಿನ ನಿಮ್ಮ ಸ್ವಂತ ಆರ್ಡರ್‌ಗಳಿಂದ ಲೆಕ್ಕ ಹಾಕಲಾಗಿದೆ: ಭರವಸೆ ನೀಡಿದ ದಿನಾಂಕಗಳು, ನಿಮ್ಮ ಸೈಟ್‌ಗಳಲ್ಲಿ ಸ್ವೀಕರಿಸಿದ್ದು, ಹಿಂತಿರುಗಿಸುವಿಕೆಗಳು, ಕ್ಲೈಮ್‌ಗಳು ಮತ್ತು ಇನ್‌ವಾಯ್ಸ್‌ಗಳು. ನಿಮ್ಮ ಆರ್ಡರ್‌ಗಳನ್ನು ಮಾತ್ರ ಎಣಿಸಲಾಗುತ್ತದೆ, ಮತ್ತು ಒಟ್ಟಾರೆ ಅಂಕ ಇಲ್ಲ.',
    link: 'ನಿಮ್ಮೊಂದಿಗೆ ಈ ಪೂರೈಕೆದಾರ',
    backLabel: 'ನಿಮ್ಮ ಖರೀದಿಗಳು',
    windowLine: 'ನಿಮ್ಮ {orders} ಆರ್ಡರ್‌ಗಳು, {from} ರಿಂದ {to} ವರೆಗೆ ಪಾವತಿಸಿದವು.',
    minSample: 'ಒಂದು ಅಂಕಿ {n} ಆರ್ಡರ್‌ಗಳಾದ ನಂತರ ಮಾತ್ರ ದರವನ್ನು ತೋರಿಸುತ್ತದೆ.',
    metricOnTime: 'ಸಮಯಕ್ಕೆ ತಲುಪಿಸಿದ್ದು',
    metricInFull: 'ಪೂರ್ಣವಾಗಿ ತಲುಪಿಸಿದ್ದು',
    metricAcceptResponse: 'ನಿಮ್ಮ ಆರ್ಡರ್ ಒಪ್ಪಿಕೊಳ್ಳಲು ತೆಗೆದುಕೊಂಡ ಸಮಯ',
    metricCancellations: 'ಪೂರೈಕೆದಾರರು ರದ್ದುಗೊಳಿಸಿದ ಆರ್ಡರ್‌ಗಳು',
    metricShortages: 'ಕಡಿಮೆ ಬಂದ ಘಟಕಗಳು',
    metricQualityRejections: 'ಗುಣಮಟ್ಟದ ಕಾರಣ ತಿರಸ್ಕರಿಸಿದ ಘಟಕಗಳು',
    metricDisputeResolution: 'ವಿವಾದ ಇತ್ಯರ್ಥಕ್ಕೆ ತೆಗೆದುಕೊಂಡ ಸಮಯ',
    metricInvoiceMatch: 'ಹೊಂದಿಕೆಯಾಗದ ಇನ್‌ವಾಯ್ಸ್‌ಗಳು',
    formulaOnTime:
      'ಮೊದಲು ಭರವಸೆ ನೀಡಿದ ದಿನಾಂಕದೊಳಗೆ ತಲುಪಿಸಿದ ಆರ್ಡರ್‌ಗಳು, ಭರವಸೆಯ ದಿನಾಂಕವಿದ್ದು ತಲುಪಿದ ಅಥವಾ ದಿನಾಂಕ ಮೀರಿದ ಆರ್ಡರ್‌ಗಳಲ್ಲಿ. ಪೂರೈಕೆದಾರರು ನಂತರ ತಿಳಿಸುವ ದಿನಾಂಕ ಇದನ್ನು ಬದಲಿಸುವುದಿಲ್ಲ.',
    formulaInFull:
      'ನಿಮ್ಮ ಸೈಟ್ ಸ್ವೀಕರಿಸಿದ ಘಟಕಗಳು, ಆರ್ಡರ್ ಮಾಡಿದ ಘಟಕಗಳಲ್ಲಿ, ರಸೀದಿ ದಾಖಲಾದ ಆರ್ಡರ್‌ಗಳ ಮೇಲೆ.',
    formulaAcceptResponse: 'ನಿಮ್ಮ ಪಾವತಿಯಿಂದ ಪೂರೈಕೆದಾರರು ಆರ್ಡರ್ ಒಪ್ಪಿಕೊಳ್ಳುವವರೆಗಿನ ಮಧ್ಯಮ ಸಮಯ.',
    formulaCancellations:
      'ಪೂರೈಕೆದಾರರು ರದ್ದುಗೊಳಿಸಿದ ಅಥವಾ ಸಮಯಕ್ಕೆ ಒಪ್ಪಿಕೊಳ್ಳದ ಆರ್ಡರ್‌ಗಳು, ನೀವು ಪಾವತಿಸಿದ ಎಲ್ಲಾ ಆರ್ಡರ್‌ಗಳಲ್ಲಿ.',
    formulaShortages:
      'ರಸೀದಿಯಲ್ಲಿ ಕಡಿಮೆ ಬಂದ ಅಥವಾ ಕಳುಹಿಸದ ಘಟಕಗಳು, ಆರ್ಡರ್ ಮಾಡಿದ ಘಟಕಗಳಲ್ಲಿ, ರಸೀದಿ ಅಥವಾ ಮುಕ್ತಾಯ ದಾಖಲಾದ ಆರ್ಡರ್‌ಗಳ ಮೇಲೆ.',
    formulaQualityRejections:
      'ಹಾನಿಗೊಂಡ, ತಿರಸ್ಕರಿಸಿದ ಅಥವಾ ದೋಷದ ಕಾರಣ ಹಿಂತಿರುಗಿಸಿದ ಘಟಕಗಳು, ರಸೀದಿ ಇರುವ ಆರ್ಡರ್‌ಗಳ ಆರ್ಡರ್ ಮಾಡಿದ ಘಟಕಗಳಲ್ಲಿ.',
    formulaDisputeResolution:
      'ಸರಕಿನ ಬಗ್ಗೆ ಕ್ಲೈಮ್ ಅಥವಾ ವಿವಾದ ತೆರೆದಾಗಿನಿಂದ ಅದರ ನಿರ್ಧಾರದವರೆಗಿನ ಮಧ್ಯಮ ಸಮಯ.',
    formulaInvoiceMatch:
      'ಇನ್‌ವಾಯ್ಸ್, ಖರೀದಿ ಆದೇಶ ಮತ್ತು ರಸೀದಿ ಹೊಂದಿಕೆಯಾಗದ ಆರ್ಡರ್‌ಗಳು, ಹೊಂದಾಣಿಕೆ ಮಾಡಿದ ಆರ್ಡರ್‌ಗಳಲ್ಲಿ.',
    valueShare: '{value}%',
    valueHours: '{value} ಗಂಟೆಗಳು',
    valueDays: '{value} ದಿನಗಳು',
    notEnough: 'ಇನ್ನೂ ಸಾಕಷ್ಟು ಇತಿಹಾಸವಿಲ್ಲ: {need} ರಲ್ಲಿ {have} ಆರ್ಡರ್‌ಗಳು.',
    nothing: 'ಅಳೆಯಲು ಇನ್ನೂ ಏನೂ ಇಲ್ಲ.',
    countsOrders: '{denominator} ರಲ್ಲಿ {numerator} ಆರ್ಡರ್‌ಗಳು; {sample} ಆರ್ಡರ್‌ಗಳನ್ನು ಎಣಿಸಲಾಗಿದೆ.',
    countsUnits: '{denominator} ರಲ್ಲಿ {numerator} ಘಟಕಗಳು; {sample} ಆರ್ಡರ್‌ಗಳನ್ನು ಎಣಿಸಲಾಗಿದೆ.',
    countsHours:
      '{sample} ಆರ್ಡರ್‌ಗಳನ್ನು ಎಣಿಸಲಾಗಿದೆ; {timed} ಸಮಯ ಅಳೆಯಲಾಗಿದೆ, {waiting} ಉತ್ತರವಿಲ್ಲದ ಅಥವಾ ಇನ್ನೂ ತೆರೆದಿರುವ.',
    leftOut: 'ಬಿಟ್ಟಿರುವುದು: {list}.',
    leftOutItem: '{n} ರಲ್ಲಿ {why}',
    whyNoPromise: 'ಭರವಸೆಯ ದಿನಾಂಕ ಇಲ್ಲ',
    whyPromiseNotDue: 'ಭರವಸೆಯ ದಿನಾಂಕ ಇನ್ನೂ ಬಂದಿಲ್ಲ',
    whyAwaitingBalance: 'ಬಾಕಿ ಪಾವತಿಗಾಗಿ ತಡೆಹಿಡಿಯಲಾಗಿದೆ',
    whyCancelledByBuyer: 'ನಿಮ್ಮ ಸ್ವಂತ ರದ್ದತಿ',
    whyCancelled: 'ಒಪ್ಪಿಗೆಯ ಗಡುವಿಗೆ ಮೊದಲು ರದ್ದತಿ',
    whyNotAccepted: 'ಇನ್ನೂ ಒಪ್ಪಿಗೆ ಇಲ್ಲ',
    whyNoReceipt: 'ರಸೀದಿ ದಾಖಲಾಗಿಲ್ಲ',
    whyNoDispute: 'ವಿವಾದ ಇಲ್ಲ',
    whyStillOpen: 'ವಿವಾದ ಇನ್ನೂ ತೆರೆದಿದೆ',
    whyNotMatched: 'ಇನ್ನೂ ಹೊಂದಾಣಿಕೆ ಇಲ್ಲ',
    whyCorrected: 'ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ತಂಡ ಒಪ್ಪಿದ ತಿದ್ದುಪಡಿ',
  },
});
