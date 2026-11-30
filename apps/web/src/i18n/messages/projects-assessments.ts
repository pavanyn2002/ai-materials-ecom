// Independent assessments of a disputed milestone on the customer's project page
// (lib/account/assessments.ts, components/account/project-assessments.tsx; TP-05).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsAssessments = defineCatalogue('projectsAssessments', {
  en: {
    title: 'Independent assessment',
    lede: 'An independent engineer checks disputed work on site before a decision is made.',
    ordered:
      '{milestone}: {assessor} will assess the work. Nothing is decided until their report is in.',
    visit: 'Visit planned for {date}.',
    feeOrdered:
      'The fee is {fee}. The side found at fault pays it; half each if the fault is shared.',
    reported: '{milestone}: {assessor} has reported.',
    findings: 'What they found',
    'fault.vendor': 'They found the contractor at fault.',
    'fault.customer': 'They found the fault on your side.',
    'fault.shared': 'They found the fault shared between you and the contractor.',
    'fault.neither': 'They found neither side at fault.',
    yourShare: 'Of the {fee} fee, your share is {share}.',
    noShare: 'You pay nothing of the {fee} fee.',
  },
  hi: {
    title: 'स्वतंत्र आकलन',
    lede: 'फ़ैसले से पहले एक स्वतंत्र इंजीनियर साइट पर विवादित काम की जाँच करता है।',
    ordered: '{milestone}: {assessor} काम का आकलन करेंगे। उनकी रिपोर्ट आने तक कुछ तय नहीं होगा।',
    visit: '{date} को दौरा तय है।',
    feeOrdered: 'शुल्क {fee} है। जिसकी ग़लती पाई जाए वह देता है; ग़लती साझा हो तो आधा-आधा।',
    reported: '{milestone}: {assessor} ने रिपोर्ट दे दी है।',
    findings: 'उन्होंने क्या पाया',
    'fault.vendor': 'उन्होंने ठेकेदार की ग़लती पाई।',
    'fault.customer': 'उन्होंने आपकी ओर से ग़लती पाई।',
    'fault.shared': 'उन्होंने ग़लती आप और ठेकेदार दोनों की पाई।',
    'fault.neither': 'उन्होंने किसी की ग़लती नहीं पाई।',
    yourShare: '{fee} शुल्क में आपका हिस्सा {share} है।',
    noShare: '{fee} शुल्क में से आपको कुछ नहीं देना है।',
  },
  kn: {
    title: 'ಸ್ವತಂತ್ರ ಮೌಲ್ಯಮಾಪನ',
    lede: 'ನಿರ್ಧಾರಕ್ಕೂ ಮೊದಲು ಸ್ವತಂತ್ರ ಎಂಜಿನಿಯರ್ ವಿವಾದಿತ ಕೆಲಸವನ್ನು ಸೈಟ್‌ನಲ್ಲಿ ಪರಿಶೀಲಿಸುತ್ತಾರೆ.',
    ordered:
      '{milestone}: {assessor} ಕೆಲಸವನ್ನು ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತಾರೆ. ಅವರ ವರದಿ ಬರುವವರೆಗೆ ಏನನ್ನೂ ನಿರ್ಧರಿಸುವುದಿಲ್ಲ.',
    visit: '{date} ರಂದು ಭೇಟಿ ನಿಗದಿಯಾಗಿದೆ.',
    feeOrdered:
      'ಶುಲ್ಕ {fee}. ತಪ್ಪು ಯಾರದೆಂದು ಕಂಡುಬರುತ್ತದೋ ಅವರು ಪಾವತಿಸುತ್ತಾರೆ; ತಪ್ಪು ಹಂಚಿಕೆಯಾದರೆ ಅರ್ಧ ಅರ್ಧ.',
    reported: '{milestone}: {assessor} ವರದಿ ನೀಡಿದ್ದಾರೆ.',
    findings: 'ಅವರು ಕಂಡುಕೊಂಡದ್ದು',
    'fault.vendor': 'ಅವರು ಗುತ್ತಿಗೆದಾರರ ತಪ್ಪು ಕಂಡುಕೊಂಡರು.',
    'fault.customer': 'ಅವರು ನಿಮ್ಮ ಕಡೆಯ ತಪ್ಪು ಕಂಡುಕೊಂಡರು.',
    'fault.shared': 'ಅವರು ತಪ್ಪು ನಿಮ್ಮ ಮತ್ತು ಗುತ್ತಿಗೆದಾರರ ನಡುವೆ ಹಂಚಿಕೆಯಾಗಿದೆ ಎಂದು ಕಂಡುಕೊಂಡರು.',
    'fault.neither': 'ಅವರು ಯಾರ ತಪ್ಪೂ ಕಾಣಲಿಲ್ಲ.',
    yourShare: '{fee} ಶುಲ್ಕದಲ್ಲಿ ನಿಮ್ಮ ಪಾಲು {share}.',
    noShare: '{fee} ಶುಲ್ಕದಲ್ಲಿ ನೀವು ಏನನ್ನೂ ಪಾವತಿಸಬೇಕಿಲ್ಲ.',
  },
});
