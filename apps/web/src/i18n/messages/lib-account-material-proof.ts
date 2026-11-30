// Test certificates, the buyer's checks, the materials used on a project and the authorised-seller
// badge (lib/account/material-proof.ts; material-proof.md P1–P9). Never "verified" or "genuine":
// the platform records what the seller attached and what was checked (P8).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountMaterialProof = defineCatalogue('libAccountMaterialProof', {
  en: {
    title: 'Test certificates',
    lede: 'The seller attached these for the goods. Check the batch printed on the goods against each one; we record what you checked. We do not test materials ourselves.',
    none: 'The seller has not attached a test certificate.',
    kind: '{kind, select, mill_test {Mill test certificate} cement_test {Cement test certificate} lab_report {Laboratory test report} bis_licence {BIS licence} other {Maker’s certificate}}',
    heading: '{kind} {number}, batch {batch}',
    issuer: 'Issued by {issuer}',
    issuedOn: 'Issued by {issuer} on {date}',
    covers: 'For {items}',
    attached: 'Attached by the seller on {date}',
    openFile: 'Open the certificate',
    noFile: 'The file is not ready yet',
    unchecked: 'Not checked yet',
    withdrawn: 'Withdrawn by the seller: {reason}',
    matchesByYou: 'You checked it on {date}: it matched',
    matchesByBuyer: 'Checked on {date} by the buyer’s site team: it matched',
    mismatchByYou: 'You checked it on {date}: it did not match ({note})',
    mismatchByBuyer: 'Checked on {date} by the buyer’s site team: it did not match ({note})',
    evidence:
      '{batch, select, none {} other {Batch read on the goods: {batch}. }}{document, select, yes {Certificate seen. } other {}}{marking, select, yes {Brand or ISI mark seen.} other {}}',
    checkTitle: 'Record your check',
    batchSeen: 'Batch printed on the goods (if you read it)',
    documentSeen: 'I looked at the certificate',
    markingSeen: 'I saw the brand or ISI mark on the goods',
    outcome: 'What you found',
    outcomeMatches: 'It matches the goods',
    outcomeMismatch: 'It does not match',
    note: 'What did not match (needed if it does not match)',
    checkSubmit: 'Save the check',
    checkHint:
      'A differing batch is always saved as “does not match”. Your check stays on the order as written; the seller sees it.',
    notice:
      '{notice, select, checked {Your check is saved.} evidence {Say what you checked: the batch on the goods, or that you looked at the certificate.} note {Say what did not match.} withdrawn {The seller withdrew that certificate.} other {That did not work; try again.}}',
    usedTitle: 'Materials used',
    usedLede:
      'What was delivered to your site, with the brand, the seller, the batch and the test certificates. We show what the seller attached and what was checked; we do not test materials ourselves.',
    usedNone: 'Nothing has been delivered to your site through us yet.',
    usedSource:
      '{source, select, own {Your order} other {Bought by your contractor}}, delivered {date}',
    usedSeller: 'Sold by {seller}',
    usedBatches: 'Batch {batches}',
    usedNoCertificate: 'No test certificate attached',
    authorised:
      '{role, select, distributor {Authorised distributor of {brand}} other {Authorised dealer of {brand}}}',
    badge:
      '{role, select, distributor {Sold by an authorised distributor} other {Sold by an authorised dealer}}',
  },
  hi: {
    title: 'परीक्षण प्रमाणपत्र',
    lede: 'विक्रेता ने सामान के लिए ये जोड़े हैं। सामान पर छपे बैच को हर एक से मिलाएँ; आपने जो जाँचा, हम वह दर्ज करते हैं। हम ख़ुद सामग्री की जाँच नहीं करते।',
    none: 'विक्रेता ने कोई परीक्षण प्रमाणपत्र नहीं जोड़ा है।',
    kind: '{kind, select, mill_test {मिल परीक्षण प्रमाणपत्र} cement_test {सीमेंट परीक्षण प्रमाणपत्र} lab_report {प्रयोगशाला परीक्षण रिपोर्ट} bis_licence {BIS लाइसेंस} other {निर्माता का प्रमाणपत्र}}',
    heading: '{kind} {number}, बैच {batch}',
    issuer: '{issuer} द्वारा जारी',
    issuedOn: '{issuer} द्वारा {date} को जारी',
    covers: '{items} के लिए',
    attached: 'विक्रेता ने {date} को जोड़ा',
    openFile: 'प्रमाणपत्र खोलें',
    noFile: 'फ़ाइल अभी तैयार नहीं है',
    unchecked: 'अभी जाँचा नहीं गया',
    withdrawn: 'विक्रेता ने वापस लिया: {reason}',
    matchesByYou: 'आपने {date} को जाँचा: यह मेल खाता था',
    matchesByBuyer: 'खरीदार की साइट टीम ने {date} को जाँचा: यह मेल खाता था',
    mismatchByYou: 'आपने {date} को जाँचा: यह मेल नहीं खाता था ({note})',
    mismatchByBuyer: 'खरीदार की साइट टीम ने {date} को जाँचा: यह मेल नहीं खाता था ({note})',
    evidence:
      '{batch, select, none {} other {सामान पर पढ़ा गया बैच: {batch}। }}{document, select, yes {प्रमाणपत्र देखा। } other {}}{marking, select, yes {ब्रांड या ISI चिह्न देखा।} other {}}',
    checkTitle: 'अपनी जाँच दर्ज करें',
    batchSeen: 'सामान पर छपा बैच (अगर आपने पढ़ा)',
    documentSeen: 'मैंने प्रमाणपत्र देखा',
    markingSeen: 'मैंने सामान पर ब्रांड या ISI चिह्न देखा',
    outcome: 'आपने क्या पाया',
    outcomeMatches: 'यह सामान से मेल खाता है',
    outcomeMismatch: 'यह मेल नहीं खाता',
    note: 'क्या मेल नहीं खाया (मेल न खाने पर ज़रूरी)',
    checkSubmit: 'जाँच सहेजें',
    checkHint:
      'अलग बैच हमेशा “मेल नहीं खाता” के रूप में सहेजा जाता है। आपकी जाँच ऑर्डर पर जैसी लिखी है वैसी रहती है; विक्रेता इसे देखता है।',
    notice:
      '{notice, select, checked {आपकी जाँच सहेज ली गई।} evidence {बताएँ कि आपने क्या जाँचा: सामान पर बैच, या कि आपने प्रमाणपत्र देखा।} note {बताएँ कि क्या मेल नहीं खाया।} withdrawn {विक्रेता ने वह प्रमाणपत्र वापस ले लिया।} other {यह नहीं हुआ; फिर से कोशिश करें।}}',
    usedTitle: 'इस्तेमाल की गई सामग्री',
    usedLede:
      'आपकी साइट पर क्या पहुँचाया गया, ब्रांड, विक्रेता, बैच और परीक्षण प्रमाणपत्रों के साथ। हम दिखाते हैं कि विक्रेता ने क्या जोड़ा और क्या जाँचा गया; हम ख़ुद सामग्री की जाँच नहीं करते।',
    usedNone: 'अभी तक हमारे ज़रिए आपकी साइट पर कुछ नहीं पहुँचाया गया।',
    usedSource:
      '{source, select, own {आपका ऑर्डर} other {आपके ठेकेदार ने खरीदा}}, {date} को पहुँचाया गया',
    usedSeller: '{seller} ने बेचा',
    usedBatches: 'बैच {batches}',
    usedNoCertificate: 'कोई परीक्षण प्रमाणपत्र नहीं जोड़ा गया',
    authorised:
      '{role, select, distributor {{brand} के अधिकृत वितरक} other {{brand} के अधिकृत डीलर}}',
    badge: '{role, select, distributor {अधिकृत वितरक बेचता है} other {अधिकृत डीलर बेचता है}}',
  },
  kn: {
    title: 'ಪರೀಕ್ಷಾ ಪ್ರಮಾಣಪತ್ರಗಳು',
    lede: 'ಮಾರಾಟಗಾರರು ಸರಕಿಗಾಗಿ ಇವುಗಳನ್ನು ಸೇರಿಸಿದ್ದಾರೆ. ಸರಕಿನ ಮೇಲೆ ಮುದ್ರಿಸಿದ ಬ್ಯಾಚ್ ಅನ್ನು ಪ್ರತಿಯೊಂದರೊಂದಿಗೆ ಹೋಲಿಸಿ; ನೀವು ಪರಿಶೀಲಿಸಿದ್ದನ್ನು ನಾವು ದಾಖಲಿಸುತ್ತೇವೆ. ನಾವೇ ಸಾಮಗ್ರಿಗಳನ್ನು ಪರೀಕ್ಷಿಸುವುದಿಲ್ಲ.',
    none: 'ಮಾರಾಟಗಾರರು ಯಾವುದೇ ಪರೀಕ್ಷಾ ಪ್ರಮಾಣಪತ್ರವನ್ನು ಸೇರಿಸಿಲ್ಲ.',
    kind: '{kind, select, mill_test {ಮಿಲ್ ಪರೀಕ್ಷಾ ಪ್ರಮಾಣಪತ್ರ} cement_test {ಸಿಮೆಂಟ್ ಪರೀಕ್ಷಾ ಪ್ರಮಾಣಪತ್ರ} lab_report {ಪ್ರಯೋಗಾಲಯ ಪರೀಕ್ಷಾ ವರದಿ} bis_licence {BIS ಪರವಾನಗಿ} other {ತಯಾರಕರ ಪ್ರಮಾಣಪತ್ರ}}',
    heading: '{kind} {number}, ಬ್ಯಾಚ್ {batch}',
    issuer: '{issuer} ನೀಡಿದ್ದು',
    issuedOn: '{issuer} {date} ರಂದು ನೀಡಿದ್ದು',
    covers: '{items} ಗಾಗಿ',
    attached: 'ಮಾರಾಟಗಾರರು {date} ರಂದು ಸೇರಿಸಿದ್ದಾರೆ',
    openFile: 'ಪ್ರಮಾಣಪತ್ರ ತೆರೆಯಿರಿ',
    noFile: 'ಫೈಲ್ ಇನ್ನೂ ಸಿದ್ಧವಾಗಿಲ್ಲ',
    unchecked: 'ಇನ್ನೂ ಪರಿಶೀಲಿಸಿಲ್ಲ',
    withdrawn: 'ಮಾರಾಟಗಾರರು ಹಿಂಪಡೆದಿದ್ದಾರೆ: {reason}',
    matchesByYou: 'ನೀವು {date} ರಂದು ಪರಿಶೀಲಿಸಿದ್ದೀರಿ: ಇದು ಹೊಂದಿಕೆಯಾಯಿತು',
    matchesByBuyer: 'ಖರೀದಿದಾರರ ಸೈಟ್ ತಂಡ {date} ರಂದು ಪರಿಶೀಲಿಸಿದೆ: ಇದು ಹೊಂದಿಕೆಯಾಯಿತು',
    mismatchByYou: 'ನೀವು {date} ರಂದು ಪರಿಶೀಲಿಸಿದ್ದೀರಿ: ಇದು ಹೊಂದಿಕೆಯಾಗಲಿಲ್ಲ ({note})',
    mismatchByBuyer: 'ಖರೀದಿದಾರರ ಸೈಟ್ ತಂಡ {date} ರಂದು ಪರಿಶೀಲಿಸಿದೆ: ಇದು ಹೊಂದಿಕೆಯಾಗಲಿಲ್ಲ ({note})',
    evidence:
      '{batch, select, none {} other {ಸರಕಿನ ಮೇಲೆ ಓದಿದ ಬ್ಯಾಚ್: {batch}. }}{document, select, yes {ಪ್ರಮಾಣಪತ್ರ ನೋಡಲಾಗಿದೆ. } other {}}{marking, select, yes {ಬ್ರ್ಯಾಂಡ್ ಅಥವಾ ISI ಗುರುತು ನೋಡಲಾಗಿದೆ.} other {}}',
    checkTitle: 'ನಿಮ್ಮ ಪರಿಶೀಲನೆಯನ್ನು ದಾಖಲಿಸಿ',
    batchSeen: 'ಸರಕಿನ ಮೇಲೆ ಮುದ್ರಿಸಿದ ಬ್ಯಾಚ್ (ನೀವು ಓದಿದ್ದರೆ)',
    documentSeen: 'ನಾನು ಪ್ರಮಾಣಪತ್ರವನ್ನು ನೋಡಿದ್ದೇನೆ',
    markingSeen: 'ನಾನು ಸರಕಿನ ಮೇಲೆ ಬ್ರ್ಯಾಂಡ್ ಅಥವಾ ISI ಗುರುತು ನೋಡಿದ್ದೇನೆ',
    outcome: 'ನೀವು ಕಂಡದ್ದು',
    outcomeMatches: 'ಇದು ಸರಕಿಗೆ ಹೊಂದಿಕೆಯಾಗುತ್ತದೆ',
    outcomeMismatch: 'ಇದು ಹೊಂದಿಕೆಯಾಗುವುದಿಲ್ಲ',
    note: 'ಯಾವುದು ಹೊಂದಿಕೆಯಾಗಲಿಲ್ಲ (ಹೊಂದಿಕೆಯಾಗದಿದ್ದರೆ ಅಗತ್ಯ)',
    checkSubmit: 'ಪರಿಶೀಲನೆ ಉಳಿಸಿ',
    checkHint:
      'ಬೇರೆ ಬ್ಯಾಚ್ ಯಾವಾಗಲೂ “ಹೊಂದಿಕೆಯಾಗುವುದಿಲ್ಲ” ಎಂದು ಉಳಿಸಲಾಗುತ್ತದೆ. ನಿಮ್ಮ ಪರಿಶೀಲನೆ ಆರ್ಡರ್‌ನಲ್ಲಿ ಬರೆದಂತೆಯೇ ಉಳಿಯುತ್ತದೆ; ಮಾರಾಟಗಾರರು ಅದನ್ನು ನೋಡುತ್ತಾರೆ.',
    notice:
      '{notice, select, checked {ನಿಮ್ಮ ಪರಿಶೀಲನೆ ಉಳಿಸಲಾಗಿದೆ.} evidence {ನೀವು ಏನು ಪರಿಶೀಲಿಸಿದಿರಿ ಎಂದು ತಿಳಿಸಿ: ಸರಕಿನ ಮೇಲಿನ ಬ್ಯಾಚ್, ಅಥವಾ ಪ್ರಮಾಣಪತ್ರ ನೋಡಿದ್ದು.} note {ಯಾವುದು ಹೊಂದಿಕೆಯಾಗಲಿಲ್ಲ ಎಂದು ತಿಳಿಸಿ.} withdrawn {ಮಾರಾಟಗಾರರು ಆ ಪ್ರಮಾಣಪತ್ರವನ್ನು ಹಿಂಪಡೆದಿದ್ದಾರೆ.} other {ಅದು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.}}',
    usedTitle: 'ಬಳಸಿದ ಸಾಮಗ್ರಿಗಳು',
    usedLede:
      'ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಏನು ತಲುಪಿಸಲಾಗಿದೆ, ಬ್ರ್ಯಾಂಡ್, ಮಾರಾಟಗಾರ, ಬ್ಯಾಚ್ ಮತ್ತು ಪರೀಕ್ಷಾ ಪ್ರಮಾಣಪತ್ರಗಳೊಂದಿಗೆ. ಮಾರಾಟಗಾರರು ಏನು ಸೇರಿಸಿದರು ಮತ್ತು ಏನು ಪರಿಶೀಲಿಸಲಾಗಿದೆ ಎಂದು ನಾವು ತೋರಿಸುತ್ತೇವೆ; ನಾವೇ ಸಾಮಗ್ರಿಗಳನ್ನು ಪರೀಕ್ಷಿಸುವುದಿಲ್ಲ.',
    usedNone: 'ನಮ್ಮ ಮೂಲಕ ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಇನ್ನೂ ಏನನ್ನೂ ತಲುಪಿಸಲಾಗಿಲ್ಲ.',
    usedSource:
      '{source, select, own {ನಿಮ್ಮ ಆರ್ಡರ್} other {ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಖರೀದಿಸಿದ್ದು}}, {date} ರಂದು ತಲುಪಿಸಲಾಗಿದೆ',
    usedSeller: '{seller} ಮಾರಾಟ ಮಾಡಿದ್ದು',
    usedBatches: 'ಬ್ಯಾಚ್ {batches}',
    usedNoCertificate: 'ಯಾವುದೇ ಪರೀಕ್ಷಾ ಪ್ರಮಾಣಪತ್ರ ಸೇರಿಸಿಲ್ಲ',
    authorised:
      '{role, select, distributor {{brand} ನ ಅಧಿಕೃತ ವಿತರಕರು} other {{brand} ನ ಅಧಿಕೃತ ಡೀಲರ್}}',
    badge:
      '{role, select, distributor {ಅಧಿಕೃತ ವಿತರಕರು ಮಾರುತ್ತಾರೆ} other {ಅಧಿಕೃತ ಡೀಲರ್ ಮಾರುತ್ತಾರೆ}}',
  },
});
