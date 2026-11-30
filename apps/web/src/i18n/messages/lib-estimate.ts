// Estimators in words (lib/estimate.ts): a package's price, a job's length, the answer's sentence.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libEstimate = defineCatalogue('libEstimate', {
  en: {
    perUnit: '{price} per {unit} + GST',
    hoursMinutes: '{hours} h {minutes} min',
    minutes: '{minutes} minutes',
    hours: '{hours, plural, =1 {# hour} other {# hours}}',
    amountOfPackage: '{amount} of {name}',
    sentence: '{total} for {what} in {city}, GST included',
    gstLine: '{gst} GST at {rate}%',
  },
  hi: {
    perUnit: '{price} प्रति {unit} + GST',
    hoursMinutes: '{hours} घं {minutes} मि',
    minutes: '{minutes} मिनट',
    hours: '{hours, plural, =1 {# घंटा} other {# घंटे}}',
    amountOfPackage: '{amount} {name}',
    sentence: '{city} में {what} के लिए {total}, GST सहित',
    gstLine: '{rate}% पर {gst} GST',
  },
  kn: {
    perUnit: 'ಪ್ರತಿ {unit} ಗೆ {price} + GST',
    hoursMinutes: '{hours} ಗಂ {minutes} ನಿ',
    minutes: '{minutes} ನಿಮಿಷಗಳು',
    hours: '{hours, plural, =1 {# ಗಂಟೆ} other {# ಗಂಟೆಗಳು}}',
    amountOfPackage: '{amount} {name}',
    sentence: '{city} ನಲ್ಲಿ {what} ಗೆ {total}, GST ಸೇರಿ',
    gstLine: '{rate}% ದರದಲ್ಲಿ {gst} GST',
  },
});
