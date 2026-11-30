// Work on site, on the project home (components/account/work-progress): tasks done, crew days.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsWorkProgress = defineCatalogue('projectsWorkProgress', {
  en: {
    tasks: '{done} of {total, plural, one {# task} other {# tasks}} done',
    tasksPercent: '{done} of {total, plural, one {# task} other {# tasks}} done ({percent}%)',
    noSiteDays: 'No site days recorded yet.',
    siteDays:
      'Crew on site {days, plural, one {# day} other {# days}}; last on {date} with {headcount, plural, one {# person} other {# people}}.',
    title: 'Work on site',
    inAll: '{tasks} in all.',
    taskDone: 'Done: {label}',
    taskOpen: 'Open: {label}',
    optional: ' (optional)',
  },
  hi: {
    tasks: '{total, plural, one {# काम} other {# कामों}} में से {done} पूरे',
    tasksPercent: '{total, plural, one {# काम} other {# कामों}} में से {done} पूरे ({percent}%)',
    noSiteDays: 'अभी तक साइट पर कोई दिन दर्ज नहीं हुआ।',
    siteDays:
      'क्रू साइट पर {days, plural, one {# दिन} other {# दिन}} रहा; आखिरी बार {date} को {headcount, plural, one {# व्यक्ति} other {# लोगों}} के साथ।',
    title: 'साइट पर काम',
    inAll: 'कुल मिलाकर {tasks}।',
    taskDone: 'पूरा: {label}',
    taskOpen: 'बाकी: {label}',
    optional: ' (वैकल्पिक)',
  },
  kn: {
    tasks: '{total, plural, one {# ಕೆಲಸದಲ್ಲಿ} other {# ಕೆಲಸಗಳಲ್ಲಿ}} {done} ಮುಗಿದಿವೆ',
    tasksPercent:
      '{total, plural, one {# ಕೆಲಸದಲ್ಲಿ} other {# ಕೆಲಸಗಳಲ್ಲಿ}} {done} ಮುಗಿದಿವೆ ({percent}%)',
    noSiteDays: 'ಸೈಟ್‌ನಲ್ಲಿ ಇನ್ನೂ ಯಾವುದೇ ದಿನ ದಾಖಲಾಗಿಲ್ಲ.',
    siteDays:
      'ಕ್ರೂ ಸೈಟ್‌ನಲ್ಲಿ {days, plural, one {# ದಿನ} other {# ದಿನಗಳು}} ಇತ್ತು; ಕೊನೆಯದಾಗಿ {date} ರಂದು {headcount, plural, one {# ವ್ಯಕ್ತಿಯೊಂದಿಗೆ} other {# ಜನರೊಂದಿಗೆ}}.',
    title: 'ಸೈಟ್‌ನಲ್ಲಿ ಕೆಲಸ',
    inAll: 'ಒಟ್ಟು {tasks}.',
    taskDone: 'ಮುಗಿದಿದೆ: {label}',
    taskOpen: 'ಬಾಕಿ: {label}',
    optional: ' (ಐಚ್ಛಿಕ)',
  },
});
