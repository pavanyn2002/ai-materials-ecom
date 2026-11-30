// Samples in words (lib/storefront/samples.ts): how a sample is delivered, the sample box, and what
// happens to a sample's fee.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopSamples = defineCatalogue('libShopSamples', {
  en: {
    nextDay: 'Delivered free, the next working day',
    withOrder: 'Delivered free with your order',
    boxFull: 'Your sample box is full: {max} of {max}. Check out to order more.',
    boxCount: '{count} of {max} samples in your box.',
    waiting:
      'Order this product by {date} and the {fee} sample fee comes back to your payment method.',
    due: 'Your order of this product arrived, so the {capped, select, yes {{refund} of the {fee} sample fee} other {{fee} sample fee}} qualifies to come back to your payment method. We will tell you when the refund starts.',
    requestedBy:
      'Your order of this product arrived: the {capped, select, yes {{refund} of the {fee} sample fee} other {{fee} sample fee}} is on its way back to your payment method, by {date}.',
    requested:
      'Your order of this product arrived: the {capped, select, yes {{refund} of the {fee} sample fee} other {{fee} sample fee}} is on its way back to your payment method.',
    refundedOn:
      '{capped, select, yes {{refund} of the {fee} sample fee} other {{fee} sample fee}} refunded to your payment method on {date}.',
    refunded:
      '{capped, select, yes {{refund} of the {fee} sample fee} other {{fee} sample fee}} refunded to your payment method.',
    cappedNote:
      'Sample fees come back up to what your order of the product came to; the rest stays paid.',
    expired: 'The 90 days to order this product have passed; the sample fee stays paid.',
    sellerMember:
      'Samples from a seller you belong to do not qualify for a fee refund; the {fee} sample fee stays paid.',
    notQualifying:
      'Your order of this product came to less than the sample fees it would bring back, so this {fee} sample fee does not qualify for a refund and stays paid.',
    notRefundable:
      'Everything you paid for this sample order has already come back to you (after a claim or a cancellation), so there is no sample fee left to refund.',
  },
  hi: {
    nextDay: 'मुफ़्त डिलीवरी, अगले कार्य-दिवस',
    withOrder: 'आपके ऑर्डर के साथ मुफ़्त डिलीवरी',
    boxFull: 'आपका सैंपल बॉक्स भर गया है: {max} में से {max}। और ऑर्डर करने के लिए चेकआउट करें।',
    boxCount: 'आपके बॉक्स में {max} में से {count} सैंपल।',
    waiting:
      '{date} तक यह उत्पाद ऑर्डर करें और {fee} का सैंपल शुल्क आपके भुगतान के तरीके में वापस आ जाएगा।',
    due: 'इस उत्पाद का आपका ऑर्डर पहुँच गया, इसलिए {capped, select, yes {{fee} के सैंपल शुल्क में से {refund}} other {{fee} का सैंपल शुल्क}} आपके भुगतान के तरीके में वापस आने के योग्य है। रिफ़ंड शुरू होने पर हम आपको बताएँगे।',
    requestedBy:
      'इस उत्पाद का आपका ऑर्डर पहुँच गया: {capped, select, yes {{fee} के सैंपल शुल्क में से {refund}} other {{fee} का सैंपल शुल्क}} {date} तक आपके भुगतान के तरीके में वापस आ रहा है।',
    requested:
      'इस उत्पाद का आपका ऑर्डर पहुँच गया: {capped, select, yes {{fee} के सैंपल शुल्क में से {refund}} other {{fee} का सैंपल शुल्क}} आपके भुगतान के तरीके में वापस आ रहा है।',
    refundedOn:
      '{capped, select, yes {{fee} के सैंपल शुल्क में से {refund}} other {{fee} का सैंपल शुल्क}} {date} को आपके भुगतान के तरीके में वापस किया गया।',
    refunded:
      '{capped, select, yes {{fee} के सैंपल शुल्क में से {refund}} other {{fee} का सैंपल शुल्क}} आपके भुगतान के तरीके में वापस किया गया।',
    cappedNote:
      'सैंपल शुल्क उतना ही वापस आता है जितने का आपका उत्पाद का ऑर्डर था; बाकी भुगतान में रहता है।',
    expired: 'यह उत्पाद ऑर्डर करने के 90 दिन बीत गए; सैंपल शुल्क भुगतान में रहता है।',
    sellerMember:
      'जिस विक्रेता से आप जुड़े हैं, उसके सैंपल पर शुल्क वापसी नहीं मिलती; {fee} का सैंपल शुल्क भुगतान में रहता है।',
    notQualifying:
      'इस उत्पाद का आपका ऑर्डर उन सैंपल शुल्कों से कम का था जो यह वापस लाता, इसलिए {fee} का यह सैंपल शुल्क वापसी के योग्य नहीं है और भुगतान में रहता है।',
    notRefundable:
      'इस सैंपल ऑर्डर के लिए आपने जो भी भुगतान किया था वह आपको पहले ही वापस मिल चुका है (किसी दावे या रद्द करने के बाद), इसलिए वापस करने के लिए कोई सैंपल शुल्क नहीं बचा।',
  },
  kn: {
    nextDay: 'ಉಚಿತ ಡೆಲಿವರಿ, ಮುಂದಿನ ಕೆಲಸದ ದಿನ',
    withOrder: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನೊಂದಿಗೆ ಉಚಿತ ಡೆಲಿವರಿ',
    boxFull:
      'ನಿಮ್ಮ ಮಾದರಿ ಪೆಟ್ಟಿಗೆ ತುಂಬಿದೆ: {max} ರಲ್ಲಿ {max}. ಇನ್ನಷ್ಟು ಆರ್ಡರ್ ಮಾಡಲು ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    boxCount: 'ನಿಮ್ಮ ಪೆಟ್ಟಿಗೆಯಲ್ಲಿ {max} ರಲ್ಲಿ {count} ಮಾದರಿಗಳು.',
    waiting:
      '{date} ರೊಳಗೆ ಈ ಉತ್ಪನ್ನವನ್ನು ಆರ್ಡರ್ ಮಾಡಿ, {fee} ಮಾದರಿ ಶುಲ್ಕ ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂದಿರುಗುತ್ತದೆ.',
    due: 'ಈ ಉತ್ಪನ್ನದ ನಿಮ್ಮ ಆರ್ಡರ್ ತಲುಪಿದೆ, ಆದ್ದರಿಂದ {capped, select, yes {{fee} ಮಾದರಿ ಶುಲ್ಕದಲ್ಲಿ {refund}} other {{fee} ಮಾದರಿ ಶುಲ್ಕ}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂದಿರುಗಲು ಅರ್ಹವಾಗಿದೆ. ಮರುಪಾವತಿ ಆರಂಭವಾದಾಗ ನಾವು ತಿಳಿಸುತ್ತೇವೆ.',
    requestedBy:
      'ಈ ಉತ್ಪನ್ನದ ನಿಮ್ಮ ಆರ್ಡರ್ ತಲುಪಿದೆ: {capped, select, yes {{fee} ಮಾದರಿ ಶುಲ್ಕದಲ್ಲಿ {refund}} other {{fee} ಮಾದರಿ ಶುಲ್ಕ}} {date} ರೊಳಗೆ ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂದಿರುಗುತ್ತಿದೆ.',
    requested:
      'ಈ ಉತ್ಪನ್ನದ ನಿಮ್ಮ ಆರ್ಡರ್ ತಲುಪಿದೆ: {capped, select, yes {{fee} ಮಾದರಿ ಶುಲ್ಕದಲ್ಲಿ {refund}} other {{fee} ಮಾದರಿ ಶುಲ್ಕ}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂದಿರುಗುತ್ತಿದೆ.',
    refundedOn:
      '{capped, select, yes {{fee} ಮಾದರಿ ಶುಲ್ಕದಲ್ಲಿ {refund}} other {{fee} ಮಾದರಿ ಶುಲ್ಕ}} {date} ರಂದು ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗಿದೆ.',
    refunded:
      '{capped, select, yes {{fee} ಮಾದರಿ ಶುಲ್ಕದಲ್ಲಿ {refund}} other {{fee} ಮಾದರಿ ಶುಲ್ಕ}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗಿದೆ.',
    cappedNote:
      'ಉತ್ಪನ್ನದ ನಿಮ್ಮ ಆರ್ಡರ್ ಎಷ್ಟಿತ್ತೋ ಅಷ್ಟರವರೆಗೆ ಮಾದರಿ ಶುಲ್ಕಗಳು ಹಿಂದಿರುಗುತ್ತವೆ; ಉಳಿದದ್ದು ಪಾವತಿಯಲ್ಲೇ ಉಳಿಯುತ್ತದೆ.',
    expired:
      'ಈ ಉತ್ಪನ್ನವನ್ನು ಆರ್ಡರ್ ಮಾಡಲು ಇದ್ದ 90 ದಿನಗಳು ಕಳೆದಿವೆ; ಮಾದರಿ ಶುಲ್ಕ ಪಾವತಿಯಲ್ಲೇ ಉಳಿಯುತ್ತದೆ.',
    sellerMember:
      'ನೀವು ಸದಸ್ಯರಾಗಿರುವ ಮಾರಾಟಗಾರರ ಮಾದರಿಗಳಿಗೆ ಶುಲ್ಕ ಮರುಪಾವತಿ ಇಲ್ಲ; {fee} ಮಾದರಿ ಶುಲ್ಕ ಪಾವತಿಯಲ್ಲೇ ಉಳಿಯುತ್ತದೆ.',
    notQualifying:
      'ಈ ಉತ್ಪನ್ನದ ನಿಮ್ಮ ಆರ್ಡರ್ ಅದು ಹಿಂದಿರುಗಿಸುವ ಮಾದರಿ ಶುಲ್ಕಗಳಿಗಿಂತ ಕಡಿಮೆ ಇತ್ತು, ಆದ್ದರಿಂದ ಈ {fee} ಮಾದರಿ ಶುಲ್ಕ ಮರುಪಾವತಿಗೆ ಅರ್ಹವಲ್ಲ ಮತ್ತು ಪಾವತಿಯಲ್ಲೇ ಉಳಿಯುತ್ತದೆ.',
    notRefundable:
      'ಈ ಮಾದರಿ ಆರ್ಡರ್‌ಗೆ ನೀವು ಪಾವತಿಸಿದ ಎಲ್ಲವೂ ಈಗಾಗಲೇ ನಿಮಗೆ ಹಿಂದಿರುಗಿದೆ (ಕ್ಲೇಮ್ ಅಥವಾ ರದ್ದತಿಯ ನಂತರ), ಆದ್ದರಿಂದ ಮರುಪಾವತಿಸಲು ಯಾವುದೇ ಮಾದರಿ ಶುಲ್ಕ ಉಳಿದಿಲ್ಲ.',
  },
});
