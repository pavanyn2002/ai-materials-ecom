// A booking's page (account/bookings/[id]): its state, the video call, the way back to the project,
// and moving or cancelling it (G1, TP-12).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsBooking = defineCatalogue('projectsBooking', {
  en: {
    metaTitle: 'Your booking',
    'status.confirmed': 'Booked',
    'status.cancelled': 'Cancelled',
    'status.completed': 'Done',
    'status.no_show': 'Missed',
    booking: 'Booking',
    join: 'Join the video call',
    linkComing: 'Your video link is on its way and will appear here before the call.',
    toProject: 'Go to the project',
    'status.rescheduled': 'Moved to a new time',
    changeTitle: 'Change this booking',
    changeNote: 'You can move it to another free time or cancel it until shortly before it starts.',
    moveLabel: 'New time',
    moveButton: 'Move to this time',
    noTimes:
      'There is no other free time in the next two weeks. Cancel it, or contact us to find one.',
    cancelSummary: 'Cancel this booking',
    cancelWhy: 'Why are you cancelling?',
    cancelButton: 'Cancel the booking',
  },
  hi: {
    metaTitle: 'आपकी बुकिंग',
    'status.confirmed': 'बुक हो गई',
    'status.cancelled': 'रद्द',
    'status.completed': 'पूरी हुई',
    'status.no_show': 'छूट गई',
    booking: 'बुकिंग',
    join: 'वीडियो कॉल से जुड़ें',
    linkComing: 'आपका वीडियो लिंक भेजा जा रहा है और कॉल से पहले यहाँ दिखेगा।',
    toProject: 'प्रोजेक्ट पर जाएँ',
    'status.rescheduled': 'नए समय पर बदली गई',
    changeTitle: 'यह बुकिंग बदलें',
    changeNote:
      'शुरू होने से कुछ समय पहले तक आप इसे किसी दूसरे खाली समय पर बदल सकते हैं या रद्द कर सकते हैं।',
    moveLabel: 'नया समय',
    moveButton: 'इस समय पर बदलें',
    noTimes:
      'अगले दो हफ़्तों में कोई दूसरा खाली समय नहीं है। इसे रद्द करें, या समय ढूँढने के लिए हमसे संपर्क करें।',
    cancelSummary: 'यह बुकिंग रद्द करें',
    cancelWhy: 'आप क्यों रद्द कर रहे हैं?',
    cancelButton: 'बुकिंग रद्द करें',
  },
  kn: {
    metaTitle: 'ನಿಮ್ಮ ಬುಕಿಂಗ್',
    'status.confirmed': 'ಬುಕ್ ಆಗಿದೆ',
    'status.cancelled': 'ರದ್ದಾಗಿದೆ',
    'status.completed': 'ಮುಗಿದಿದೆ',
    'status.no_show': 'ತಪ್ಪಿಹೋಗಿದೆ',
    booking: 'ಬುಕಿಂಗ್',
    join: 'ವೀಡಿಯೊ ಕರೆಗೆ ಸೇರಿ',
    linkComing: 'ನಿಮ್ಮ ವೀಡಿಯೊ ಲಿಂಕ್ ಬರುತ್ತಿದೆ, ಕರೆಯ ಮೊದಲು ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ.',
    toProject: 'ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಹೋಗಿ',
    'status.rescheduled': 'ಹೊಸ ಸಮಯಕ್ಕೆ ಬದಲಾಗಿದೆ',
    changeTitle: 'ಈ ಬುಕಿಂಗ್ ಬದಲಿಸಿ',
    changeNote:
      'ಆರಂಭವಾಗುವ ಸ್ವಲ್ಪ ಮೊದಲಿನವರೆಗೆ ಇದನ್ನು ಬೇರೆ ಖಾಲಿ ಸಮಯಕ್ಕೆ ಬದಲಿಸಬಹುದು ಅಥವಾ ರದ್ದುಮಾಡಬಹುದು.',
    moveLabel: 'ಹೊಸ ಸಮಯ',
    moveButton: 'ಈ ಸಮಯಕ್ಕೆ ಬದಲಿಸಿ',
    noTimes:
      'ಮುಂದಿನ ಎರಡು ವಾರಗಳಲ್ಲಿ ಬೇರೆ ಖಾಲಿ ಸಮಯವಿಲ್ಲ. ಇದನ್ನು ರದ್ದುಮಾಡಿ, ಅಥವಾ ಸಮಯ ಹುಡುಕಲು ನಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    cancelSummary: 'ಈ ಬುಕಿಂಗ್ ರದ್ದುಮಾಡಿ',
    cancelWhy: 'ನೀವು ಏಕೆ ರದ್ದುಮಾಡುತ್ತಿದ್ದೀರಿ?',
    cancelButton: 'ಬುಕಿಂಗ್ ರದ್ದುಮಾಡಿ',
  },
});
