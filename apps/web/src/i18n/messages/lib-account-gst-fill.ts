// Filling a trade application from the GST records (lib/account/gst-fill.ts): what a lookup says.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountGstFill = defineCatalogue('libAccountGstFill', {
  en: {
    filled:
      'Filled from the GST records: {what, select, both {legal name and registered address} name {legal name} address {registered address} other {}}. Check them and change anything that is not right before you save.',
    filledTrades:
      'Filled from the GST records: {what, select, both {legal name and registered address} name {legal name} address {registered address} other {}}. Check them and change anything that is not right before you save. It trades as {tradeName}.',
    cancelled: 'This GSTIN is cancelled on the GST portal; use an active one.',
    suspended: 'This GSTIN is suspended on the GST portal; use an active one.',
    notFound: 'This GSTIN is not on the GST portal; check it, or use an active one.',
    malformed: 'That is not a GSTIN: 15 letters and digits, like 29ABCDE1234F1Z5.',
    unavailable:
      'The GST records are unavailable just now. Type the details yourself, or try again in a minute; we check the GSTIN when you save.',
    busy: 'Too many lookups in a minute. Wait a moment, or type the details yourself.',
    failed:
      'The GST records could not be read just now. Type the details yourself; we check the GSTIN when you save.',
  },
  hi: {
    filled:
      'GST रिकॉर्ड से भरा गया: {what, select, both {कानूनी नाम और पंजीकृत पता} name {कानूनी नाम} address {पंजीकृत पता} other {}}। सेव करने से पहले इन्हें जाँच लें और जो सही नहीं है उसे बदल दें।',
    filledTrades:
      'GST रिकॉर्ड से भरा गया: {what, select, both {कानूनी नाम और पंजीकृत पता} name {कानूनी नाम} address {पंजीकृत पता} other {}}। सेव करने से पहले इन्हें जाँच लें और जो सही नहीं है उसे बदल दें। यह {tradeName} नाम से कारोबार करता है।',
    cancelled: 'यह GSTIN, GST पोर्टल पर रद्द है; कोई सक्रिय GSTIN इस्तेमाल करें।',
    suspended: 'यह GSTIN, GST पोर्टल पर निलंबित है; कोई सक्रिय GSTIN इस्तेमाल करें।',
    notFound: 'यह GSTIN, GST पोर्टल पर नहीं है; इसे जाँचें, या कोई सक्रिय GSTIN इस्तेमाल करें।',
    malformed: 'यह GSTIN नहीं है: 15 अक्षर और अंक, जैसे 29ABCDE1234F1Z5।',
    unavailable:
      'GST रिकॉर्ड अभी उपलब्ध नहीं हैं। विवरण खुद लिखें, या एक मिनट में फिर कोशिश करें; सेव करते समय हम GSTIN जाँचते हैं।',
    busy: 'एक मिनट में बहुत ज़्यादा बार खोजा गया। थोड़ा रुकें, या विवरण खुद लिखें।',
    failed: 'GST रिकॉर्ड अभी पढ़े नहीं जा सके। विवरण खुद लिखें; सेव करते समय हम GSTIN जाँचते हैं।',
  },
  kn: {
    filled:
      'GST ದಾಖಲೆಗಳಿಂದ ತುಂಬಲಾಗಿದೆ: {what, select, both {ಕಾನೂನುಬದ್ಧ ಹೆಸರು ಮತ್ತು ನೋಂದಾಯಿತ ವಿಳಾಸ} name {ಕಾನೂನುಬದ್ಧ ಹೆಸರು} address {ನೋಂದಾಯಿತ ವಿಳಾಸ} other {}}. ಉಳಿಸುವ ಮೊದಲು ಇವುಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಸರಿಯಿಲ್ಲದ್ದನ್ನು ಬದಲಾಯಿಸಿ.',
    filledTrades:
      'GST ದಾಖಲೆಗಳಿಂದ ತುಂಬಲಾಗಿದೆ: {what, select, both {ಕಾನೂನುಬದ್ಧ ಹೆಸರು ಮತ್ತು ನೋಂದಾಯಿತ ವಿಳಾಸ} name {ಕಾನೂನುಬದ್ಧ ಹೆಸರು} address {ನೋಂದಾಯಿತ ವಿಳಾಸ} other {}}. ಉಳಿಸುವ ಮೊದಲು ಇವುಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಸರಿಯಿಲ್ಲದ್ದನ್ನು ಬದಲಾಯಿಸಿ. ಇದು {tradeName} ಹೆಸರಿನಲ್ಲಿ ವ್ಯಾಪಾರ ಮಾಡುತ್ತದೆ.',
    cancelled: 'ಈ GSTIN, GST ಪೋರ್ಟಲ್‌ನಲ್ಲಿ ರದ್ದಾಗಿದೆ; ಸಕ್ರಿಯವಾಗಿರುವ ಒಂದನ್ನು ಬಳಸಿ.',
    suspended: 'ಈ GSTIN, GST ಪೋರ್ಟಲ್‌ನಲ್ಲಿ ಅಮಾನತುಗೊಂಡಿದೆ; ಸಕ್ರಿಯವಾಗಿರುವ ಒಂದನ್ನು ಬಳಸಿ.',
    notFound: 'ಈ GSTIN, GST ಪೋರ್ಟಲ್‌ನಲ್ಲಿ ಇಲ್ಲ; ಇದನ್ನು ಪರಿಶೀಲಿಸಿ, ಅಥವಾ ಸಕ್ರಿಯವಾಗಿರುವ ಒಂದನ್ನು ಬಳಸಿ.',
    malformed: 'ಇದು GSTIN ಅಲ್ಲ: 29ABCDE1234F1Z5 ರಂತೆ 15 ಅಕ್ಷರಗಳು ಮತ್ತು ಅಂಕಿಗಳು.',
    unavailable:
      'GST ದಾಖಲೆಗಳು ಸದ್ಯಕ್ಕೆ ಲಭ್ಯವಿಲ್ಲ. ವಿವರಗಳನ್ನು ನೀವೇ ಟೈಪ್ ಮಾಡಿ, ಅಥವಾ ಒಂದು ನಿಮಿಷದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ; ನೀವು ಉಳಿಸುವಾಗ ನಾವು GSTIN ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    busy: 'ಒಂದು ನಿಮಿಷದಲ್ಲಿ ತುಂಬಾ ಬಾರಿ ಹುಡುಕಲಾಗಿದೆ. ಸ್ವಲ್ಪ ಕಾಯಿರಿ, ಅಥವಾ ವಿವರಗಳನ್ನು ನೀವೇ ಟೈಪ್ ಮಾಡಿ.',
    failed:
      'GST ದಾಖಲೆಗಳನ್ನು ಸದ್ಯಕ್ಕೆ ಓದಲಾಗಲಿಲ್ಲ. ವಿವರಗಳನ್ನು ನೀವೇ ಟೈಪ್ ಮಾಡಿ; ನೀವು ಉಳಿಸುವಾಗ ನಾವು GSTIN ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
  },
});
