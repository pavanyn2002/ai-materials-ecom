// Site safety on the customer's project page (site-safety.md §10, FG-25): counts only, never
// names, photos or the contractor's words.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsSafety = defineCatalogue('projectsSafety', {
  en: {
    title: 'Site safety',
    incidents:
      '{total, plural, =0 {No incidents recorded} one {# incident recorded} other {# incidents recorded}}',
    open: '{n, plural, one {# still open} other {# still open}}',
    serious: '{n, plural, one {# of them serious} other {# of them serious}}',
    nearMisses: '{n, plural, =0 {No near misses} one {# near miss} other {# near misses}}',
    talks:
      '{n, plural, =0 {No toolbox talks yet} one {# toolbox talk, the last on {date}} other {# toolbox talks, the last on {date}}}',
    checks:
      '{n, plural, =0 {No safety checks yet} one {# safety check, the last on {date}} other {# safety checks, the last on {date}}}',
    failed: '{n, plural, one {# item found wanting} other {# items found wanting}}',
    permits:
      '{n, plural, =0 {No permit to work active now} one {# permit to work active now} other {# permits to work active now}}',
    note: 'Your contractor keeps the site’s safety record; ask them in the thread about anything here.',
  },
  hi: {
    title: 'साइट सुरक्षा',
    incidents:
      '{total, plural, =0 {कोई दुर्घटना दर्ज नहीं} one {# दुर्घटना दर्ज} other {# दुर्घटनाएँ दर्ज}}',
    open: '{n, plural, one {# अभी खुली} other {# अभी खुली}}',
    serious: '{n, plural, one {इनमें # गंभीर} other {इनमें # गंभीर}}',
    nearMisses:
      '{n, plural, =0 {कोई बाल-बाल बची घटना नहीं} one {# बाल-बाल बची घटना} other {# बाल-बाल बची घटनाएँ}}',
    talks:
      '{n, plural, =0 {अभी कोई टूलबॉक्स टॉक नहीं} one {# टूलबॉक्स टॉक, आखिरी {date} को} other {# टूलबॉक्स टॉक, आखिरी {date} को}}',
    checks:
      '{n, plural, =0 {अभी कोई सुरक्षा जाँच नहीं} one {# सुरक्षा जाँच, आखिरी {date} को} other {# सुरक्षा जाँच, आखिरी {date} को}}',
    failed: '{n, plural, one {# बिंदु में कमी मिली} other {# बिंदुओं में कमी मिली}}',
    permits:
      '{n, plural, =0 {अभी कोई कार्य परमिट सक्रिय नहीं} one {# कार्य परमिट अभी सक्रिय} other {# कार्य परमिट अभी सक्रिय}}',
    note: 'साइट का सुरक्षा रिकॉर्ड आपका ठेकेदार रखता है; यहाँ किसी भी बात के बारे में थ्रेड में पूछें।',
  },
  kn: {
    title: 'ಸೈಟ್ ಸುರಕ್ಷತೆ',
    incidents:
      '{total, plural, =0 {ಯಾವುದೇ ಅಪಘಾತ ದಾಖಲಾಗಿಲ್ಲ} one {# ಅಪಘಾತ ದಾಖಲಾಗಿದೆ} other {# ಅಪಘಾತಗಳು ದಾಖಲಾಗಿವೆ}}',
    open: '{n, plural, one {# ಇನ್ನೂ ತೆರೆದಿದೆ} other {# ಇನ್ನೂ ತೆರೆದಿವೆ}}',
    serious: '{n, plural, one {ಅವುಗಳಲ್ಲಿ # ಗಂಭೀರ} other {ಅವುಗಳಲ್ಲಿ # ಗಂಭೀರ}}',
    nearMisses:
      '{n, plural, =0 {ಸ್ವಲ್ಪದರಲ್ಲಿ ತಪ್ಪಿದ ಘಟನೆಗಳಿಲ್ಲ} one {# ಸ್ವಲ್ಪದರಲ್ಲಿ ತಪ್ಪಿದ ಘಟನೆ} other {# ಸ್ವಲ್ಪದರಲ್ಲಿ ತಪ್ಪಿದ ಘಟನೆಗಳು}}',
    talks:
      '{n, plural, =0 {ಇನ್ನೂ ಟೂಲ್‌ಬಾಕ್ಸ್ ಟಾಕ್ ಇಲ್ಲ} one {# ಟೂಲ್‌ಬಾಕ್ಸ್ ಟಾಕ್, ಕೊನೆಯದು {date} ರಂದು} other {# ಟೂಲ್‌ಬಾಕ್ಸ್ ಟಾಕ್‌ಗಳು, ಕೊನೆಯದು {date} ರಂದು}}',
    checks:
      '{n, plural, =0 {ಇನ್ನೂ ಸುರಕ್ಷತಾ ಪರಿಶೀಲನೆ ಇಲ್ಲ} one {# ಸುರಕ್ಷತಾ ಪರಿಶೀಲನೆ, ಕೊನೆಯದು {date} ರಂದು} other {# ಸುರಕ್ಷತಾ ಪರಿಶೀಲನೆಗಳು, ಕೊನೆಯದು {date} ರಂದು}}',
    failed: '{n, plural, one {# ಅಂಶದಲ್ಲಿ ಕೊರತೆ ಕಂಡಿದೆ} other {# ಅಂಶಗಳಲ್ಲಿ ಕೊರತೆ ಕಂಡಿದೆ}}',
    permits:
      '{n, plural, =0 {ಈಗ ಯಾವುದೇ ಕೆಲಸದ ಪರವಾನಗಿ ಸಕ್ರಿಯವಿಲ್ಲ} one {# ಕೆಲಸದ ಪರವಾನಗಿ ಈಗ ಸಕ್ರಿಯ} other {# ಕೆಲಸದ ಪರವಾನಗಿಗಳು ಈಗ ಸಕ್ರಿಯ}}',
    note: 'ಸೈಟ್‌ನ ಸುರಕ್ಷತಾ ದಾಖಲೆಯನ್ನು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಇಡುತ್ತಾರೆ; ಇಲ್ಲಿರುವ ಯಾವುದರ ಬಗ್ಗೆಯೂ ಥ್ರೆಡ್‌ನಲ್ಲಿ ಕೇಳಿ.',
  },
});
