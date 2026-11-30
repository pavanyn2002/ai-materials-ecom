// Returns and credits for buyers (docs/design/returns.md R1 to R7; plan TD-11): every return
// and credit of a seller's part, who agreed to its pickup, the seller's answer and inspection, a
// refund being sent again, what is left to return or credit, and the form that asks a credit for
// goods that never arrived. Hindi and Kannada: machine drafts for the owner's translator to
// review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountReturns = defineCatalogue('accountReturns', {
  en: {
    title: 'Returns and credits',
    lede: 'Each return or credit for some of these goods, and what is left to return or credit.',
    kindReturn: 'Return of {lines}',
    kindShortfall: 'Credit for goods not delivered: {lines}',
    lineItem: '{n} × {item}',
    status: 'Now: {status}',
    refund: 'Refund {amount}',
    waitingSeller: 'Waiting for the seller to agree to the pickup, until {when}.',
    authorisedPolicy: 'Agreed at once.',
    authorisedSupplier: 'The seller agreed.',
    authorisedOps: 'Our team agreed.',
    authorisedSilence: 'The seller did not answer in time, so it went ahead.',
    refused: 'The seller refused: “{note}”. Our team decides next.',
    rejected: 'Our team decided against it: “{note}”.',
    inspected:
      'The seller checked what came back: {resaleable} fit to sell again, {damaged} damaged.',
    objection:
      'The seller says what came back is not what was returned. Our team decides before the refund.',
    refundAgain: 'The refund did not reach you ({n} tries so far). It is being sent again.',
    refundTeam: 'Our team will contact you about this refund.',
    creditNote: 'The seller’s credit note is issued.',
    leftTitle: 'What is left',
    colItem: 'Item',
    colReturnable: 'Can be returned',
    colCreditable: 'Never arrived, can be credited',
    creditTitle: 'Ask a credit for goods that never arrived',
    creditHint:
      'Only what your receipt shows as short, or what the seller said it will not send. No pickup is needed; the money goes back to how you paid.',
    creditQty: '{item} (up to {n})',
    creditWhy: 'What happened',
    creditAsk: 'Ask for the credit',
    credited: 'Credit asked. The money goes back to how you paid.',
    invalid:
      'Choose how many of each item never arrived, within what is shown, and say what happened.',
    limit: 'This order has had as many returns and credits as it may; call us.',
    changed: 'This order’s returns changed meanwhile; look again and try once more.',
    released: 'The seller has been paid for this order; call us.',
    failed: 'That did not work; try again.',
  },
  hi: {
    title: 'वापसी और क्रेडिट',
    lede: 'इस सामान के कुछ हिस्से की हर वापसी या क्रेडिट, और जो वापस या क्रेडिट करना बाकी है।',
    kindReturn: '{lines} की वापसी',
    kindShortfall: 'न पहुँचे सामान का क्रेडिट: {lines}',
    lineItem: '{n} × {item}',
    status: 'अभी: {status}',
    refund: 'रिफ़ंड {amount}',
    waitingSeller: 'विक्रेता के पिकअप पर सहमत होने का इंतज़ार, {when} तक।',
    authorisedPolicy: 'तुरंत सहमति दी गई।',
    authorisedSupplier: 'विक्रेता सहमत हुआ।',
    authorisedOps: 'हमारी टीम सहमत हुई।',
    authorisedSilence: 'विक्रेता ने समय पर जवाब नहीं दिया, इसलिए यह आगे बढ़ी।',
    refused: 'विक्रेता ने मना किया: “{note}”। आगे हमारी टीम तय करेगी।',
    rejected: 'हमारी टीम ने इसके ख़िलाफ़ तय किया: “{note}”।',
    inspected:
      'विक्रेता ने लौटे सामान की जाँच की: {resaleable} फिर से बेचने लायक, {damaged} क्षतिग्रस्त।',
    objection:
      'विक्रेता कहता है कि जो लौटा वह वापस किया गया सामान नहीं है। रिफ़ंड से पहले हमारी टीम तय करेगी।',
    refundAgain: 'रिफ़ंड आप तक नहीं पहुँचा (अब तक {n} कोशिशें)। इसे फिर से भेजा जा रहा है।',
    refundTeam: 'इस रिफ़ंड के बारे में हमारी टीम आपसे संपर्क करेगी।',
    creditNote: 'विक्रेता का क्रेडिट नोट जारी हो गया है।',
    leftTitle: 'क्या बाकी है',
    colItem: 'सामान',
    colReturnable: 'वापस किया जा सकता है',
    colCreditable: 'कभी नहीं पहुँचा, क्रेडिट हो सकता है',
    creditTitle: 'कभी न पहुँचे सामान का क्रेडिट माँगें',
    creditHint:
      'केवल वही जो आपकी रसीद में कम दिखता है, या जिसे विक्रेता ने कहा कि वह नहीं भेजेगा। पिकअप की ज़रूरत नहीं; पैसा आपके भुगतान के तरीके में वापस जाता है।',
    creditQty: '{item} ({n} तक)',
    creditWhy: 'क्या हुआ',
    creditAsk: 'क्रेडिट माँगें',
    credited: 'क्रेडिट माँगा गया। पैसा आपके भुगतान के तरीके में वापस जाएगा।',
    invalid:
      'दिखाई गई सीमा के भीतर चुनें कि हर सामान के कितने कभी नहीं पहुँचे, और बताएँ कि क्या हुआ।',
    limit: 'इस ऑर्डर पर जितनी वापसी और क्रेडिट हो सकते थे, हो चुके हैं; हमें कॉल करें।',
    changed: 'इसी बीच इस ऑर्डर की वापसी बदल गई; फिर से देखें और दोबारा कोशिश करें।',
    released: 'इस ऑर्डर के लिए विक्रेता को भुगतान हो चुका है; हमें कॉल करें।',
    failed: 'यह नहीं हो पाया; फिर से कोशिश करें।',
  },
  kn: {
    title: 'ಹಿಂದಿರುಗಿಸುವಿಕೆ ಮತ್ತು ಕ್ರೆಡಿಟ್‌ಗಳು',
    lede: 'ಈ ಸರಕಿನ ಕೆಲವು ಭಾಗದ ಪ್ರತಿಯೊಂದು ಹಿಂದಿರುಗಿಸುವಿಕೆ ಅಥವಾ ಕ್ರೆಡಿಟ್, ಮತ್ತು ಹಿಂದಿರುಗಿಸಲು ಅಥವಾ ಕ್ರೆಡಿಟ್ ಮಾಡಲು ಉಳಿದಿರುವುದು.',
    kindReturn: '{lines} ಹಿಂದಿರುಗಿಸುವಿಕೆ',
    kindShortfall: 'ತಲುಪದ ಸರಕಿನ ಕ್ರೆಡಿಟ್: {lines}',
    lineItem: '{n} × {item}',
    status: 'ಈಗ: {status}',
    refund: 'ಮರುಪಾವತಿ {amount}',
    waitingSeller: 'ಪಿಕಪ್‌ಗೆ ಮಾರಾಟಗಾರರ ಒಪ್ಪಿಗೆಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ, {when} ವರೆಗೆ.',
    authorisedPolicy: 'ತಕ್ಷಣ ಒಪ್ಪಲಾಗಿದೆ.',
    authorisedSupplier: 'ಮಾರಾಟಗಾರರು ಒಪ್ಪಿದ್ದಾರೆ.',
    authorisedOps: 'ನಮ್ಮ ತಂಡ ಒಪ್ಪಿದೆ.',
    authorisedSilence: 'ಮಾರಾಟಗಾರರು ಸಮಯಕ್ಕೆ ಉತ್ತರಿಸಲಿಲ್ಲ, ಆದ್ದರಿಂದ ಇದು ಮುಂದುವರಿಯಿತು.',
    refused: 'ಮಾರಾಟಗಾರರು ನಿರಾಕರಿಸಿದ್ದಾರೆ: “{note}”. ಮುಂದೆ ನಮ್ಮ ತಂಡ ನಿರ್ಧರಿಸುತ್ತದೆ.',
    rejected: 'ನಮ್ಮ ತಂಡ ಇದರ ವಿರುದ್ಧ ನಿರ್ಧರಿಸಿದೆ: “{note}”.',
    inspected:
      'ಮಾರಾಟಗಾರರು ಹಿಂದಿರುಗಿದ್ದನ್ನು ಪರಿಶೀಲಿಸಿದ್ದಾರೆ: {resaleable} ಮತ್ತೆ ಮಾರಾಟಕ್ಕೆ ಯೋಗ್ಯ, {damaged} ಹಾನಿಗೊಂಡಿದೆ.',
    objection:
      'ಹಿಂದಿರುಗಿದ್ದು ಹಿಂದಿರುಗಿಸಿದ ಸರಕಲ್ಲ ಎಂದು ಮಾರಾಟಗಾರರು ಹೇಳುತ್ತಾರೆ. ಮರುಪಾವತಿಯ ಮೊದಲು ನಮ್ಮ ತಂಡ ನಿರ್ಧರಿಸುತ್ತದೆ.',
    refundAgain:
      'ಮರುಪಾವತಿ ನಿಮ್ಮನ್ನು ತಲುಪಲಿಲ್ಲ (ಇದುವರೆಗೆ {n} ಪ್ರಯತ್ನಗಳು). ಅದನ್ನು ಮತ್ತೆ ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ.',
    refundTeam: 'ಈ ಮರುಪಾವತಿಯ ಬಗ್ಗೆ ನಮ್ಮ ತಂಡ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತದೆ.',
    creditNote: 'ಮಾರಾಟಗಾರರ ಕ್ರೆಡಿಟ್ ನೋಟ್ ನೀಡಲಾಗಿದೆ.',
    leftTitle: 'ಉಳಿದಿರುವುದು',
    colItem: 'ಸರಕು',
    colReturnable: 'ಹಿಂದಿರುಗಿಸಬಹುದು',
    colCreditable: 'ಎಂದೂ ತಲುಪಿಲ್ಲ, ಕ್ರೆಡಿಟ್ ಮಾಡಬಹುದು',
    creditTitle: 'ಎಂದೂ ತಲುಪದ ಸರಕಿಗೆ ಕ್ರೆಡಿಟ್ ಕೇಳಿ',
    creditHint:
      'ನಿಮ್ಮ ರಸೀದಿಯಲ್ಲಿ ಕಡಿಮೆ ಎಂದು ತೋರಿಸಿರುವುದು, ಅಥವಾ ಮಾರಾಟಗಾರರು ಕಳುಹಿಸುವುದಿಲ್ಲ ಎಂದು ಹೇಳಿರುವುದು ಮಾತ್ರ. ಪಿಕಪ್ ಬೇಕಿಲ್ಲ; ಹಣ ನೀವು ಪಾವತಿಸಿದ ರೀತಿಗೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
    creditQty: '{item} ({n} ವರೆಗೆ)',
    creditWhy: 'ಏನಾಯಿತು',
    creditAsk: 'ಕ್ರೆಡಿಟ್ ಕೇಳಿ',
    credited: 'ಕ್ರೆಡಿಟ್ ಕೇಳಲಾಗಿದೆ. ಹಣ ನೀವು ಪಾವತಿಸಿದ ರೀತಿಗೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
    invalid:
      'ತೋರಿಸಿರುವ ಮಿತಿಯೊಳಗೆ ಪ್ರತಿ ಸರಕಿನ ಎಷ್ಟು ಎಂದೂ ತಲುಪಲಿಲ್ಲ ಎಂದು ಆರಿಸಿ, ಮತ್ತು ಏನಾಯಿತು ಎಂದು ತಿಳಿಸಿ.',
    limit: 'ಈ ಆರ್ಡರ್‌ಗೆ ಆಗಬಹುದಾದಷ್ಟು ಹಿಂದಿರುಗಿಸುವಿಕೆ ಮತ್ತು ಕ್ರೆಡಿಟ್‌ಗಳು ಆಗಿವೆ; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    changed:
      'ಈ ನಡುವೆ ಈ ಆರ್ಡರ್‌ನ ಹಿಂದಿರುಗಿಸುವಿಕೆಗಳು ಬದಲಾಗಿವೆ; ಮತ್ತೆ ನೋಡಿ ಮತ್ತು ಇನ್ನೊಮ್ಮೆ ಪ್ರಯತ್ನಿಸಿ.',
    released: 'ಈ ಆರ್ಡರ್‌ಗೆ ಮಾರಾಟಗಾರರಿಗೆ ಪಾವತಿಯಾಗಿದೆ; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    failed: 'ಅದು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
