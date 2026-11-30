// The pages shown instead of a page: not found, and no connection (the offline shell).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicFallback = defineCatalogue('publicFallback', {
  en: {
    offlineTitle: 'No connection',
    offlineText:
      'This page needs a signal. Your projects, jobs and money are safe; open the page again when you are back online.',
    urgent: 'Urgent? Call <link>{phone}</link>',
    notFoundTitle: 'We could not find that page',
    notFoundText: 'It may have moved, or it was never published.',
    home: 'Go to the homepage',
  },
  hi: {
    offlineTitle: 'कनेक्शन नहीं है',
    offlineText:
      'इस पेज के लिए नेटवर्क चाहिए। आपके प्रोजेक्ट, काम और पैसा सुरक्षित हैं; ऑनलाइन वापस आने पर पेज फिर से खोलें।',
    urgent: 'ज़रूरी है? <link>{phone}</link> पर कॉल करें',
    notFoundTitle: 'हमें वह पेज नहीं मिला',
    notFoundText: 'हो सकता है वह कहीं और चला गया हो, या कभी प्रकाशित ही न हुआ हो।',
    home: 'होमपेज पर जाएँ',
  },
  kn: {
    offlineTitle: 'ಸಂಪರ್ಕವಿಲ್ಲ',
    offlineText:
      'ಈ ಪುಟಕ್ಕೆ ನೆಟ್‌ವರ್ಕ್ ಬೇಕು. ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಮತ್ತು ಹಣ ಸುರಕ್ಷಿತವಾಗಿವೆ; ಮತ್ತೆ ಆನ್‌ಲೈನ್ ಬಂದಾಗ ಪುಟವನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ.',
    urgent: 'ತುರ್ತೇ? <link>{phone}</link> ಗೆ ಕರೆ ಮಾಡಿ',
    notFoundTitle: 'ಆ ಪುಟ ನಮಗೆ ಸಿಗಲಿಲ್ಲ',
    notFoundText: 'ಅದು ಬೇರೆಡೆ ಹೋಗಿರಬಹುದು, ಅಥವಾ ಎಂದಿಗೂ ಪ್ರಕಟವಾಗಿರಲಿಲ್ಲ.',
    home: 'ಮುಖಪುಟಕ್ಕೆ ಹೋಗಿ',
  },
});
