// When the work should finish, on the project home (components/account/project-forecast): the
// vendor's schedule's forecast against its plan and baseline, and how far the work has got.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsForecast = defineCatalogue('projectsForecast', {
  en: {
    title: 'When it should finish',
    forecast: 'Forecast finish',
    planned: 'Planned finish',
    agreed: 'Finish agreed in the plan',
    onTime: 'On time against the plan',
    late: '{n, plural, one {# working day} other {# working days}} behind the plan',
    early: '{n, plural, one {# working day} other {# working days}} ahead of the plan',
    done: '{actual}% of the work done; {planned}% was planned by today.',
    tasks: '{done} of {total, plural, one {# task} other {# tasks}} done, {inProgress} under way.',
    note: 'From your contractor’s schedule, updated as the site records progress.',
  },
  hi: {
    title: 'काम कब पूरा होना चाहिए',
    forecast: 'अनुमानित समाप्ति',
    planned: 'योजना के अनुसार समाप्ति',
    agreed: 'योजना में तय समाप्ति',
    onTime: 'योजना के अनुसार समय पर',
    late: 'योजना से {n, plural, one {# कार्य-दिवस} other {# कार्य-दिवस}} पीछे',
    early: 'योजना से {n, plural, one {# कार्य-दिवस} other {# कार्य-दिवस}} आगे',
    done: '{actual}% काम पूरा; आज तक {planned}% की योजना थी।',
    tasks:
      '{total, plural, one {# काम} other {# कामों}} में से {done} पूरे, {inProgress} चल रहे हैं।',
    note: 'आपके ठेकेदार की समय-सारणी से, साइट पर प्रगति दर्ज होने के साथ अपडेट होती है।',
  },
  kn: {
    title: 'ಕೆಲಸ ಯಾವಾಗ ಮುಗಿಯಬೇಕು',
    forecast: 'ಅಂದಾಜು ಮುಕ್ತಾಯ',
    planned: 'ಯೋಜಿತ ಮುಕ್ತಾಯ',
    agreed: 'ಯೋಜನೆಯಲ್ಲಿ ಒಪ್ಪಿದ ಮುಕ್ತಾಯ',
    onTime: 'ಯೋಜನೆಯಂತೆ ಸಮಯಕ್ಕೆ ಸರಿಯಾಗಿ',
    late: 'ಯೋಜನೆಗಿಂತ {n, plural, one {# ಕೆಲಸದ ದಿನ} other {# ಕೆಲಸದ ದಿನಗಳು}} ಹಿಂದೆ',
    early: 'ಯೋಜನೆಗಿಂತ {n, plural, one {# ಕೆಲಸದ ದಿನ} other {# ಕೆಲಸದ ದಿನಗಳು}} ಮುಂದೆ',
    done: '{actual}% ಕೆಲಸ ಮುಗಿದಿದೆ; ಇಂದಿನವರೆಗೆ {planned}% ಯೋಜಿಸಲಾಗಿತ್ತು.',
    tasks:
      '{total, plural, one {# ಕೆಲಸದಲ್ಲಿ} other {# ಕೆಲಸಗಳಲ್ಲಿ}} {done} ಮುಗಿದಿವೆ, {inProgress} ನಡೆಯುತ್ತಿವೆ.',
    note: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ವೇಳಾಪಟ್ಟಿಯಿಂದ, ಸೈಟ್‌ನಲ್ಲಿ ಪ್ರಗತಿ ದಾಖಲಾದಂತೆ ನವೀಕರಿಸಲಾಗುತ್ತದೆ.',
  },
});
