// The customer's own bookings and a video consultation they book themselves (scheduling.md §4,
// FS-06): app/account/(signed-in)/bookings/page.tsx and lib/account/bookings.ts.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountBookings = defineCatalogue('accountBookings', {
  en: {
    title: 'Your bookings',
    lede: 'Consultations, inspections, visits and jobs booked for you, soonest first. Open one to join its call, move it or cancel it.',
    listLabel: 'Upcoming bookings',
    loadError: 'Your bookings did not load. Refresh the page in a moment.',
    emptyTitle: 'Nothing booked',
    emptyText: 'Book a free video consultation below, or ask for an inspection from a project.',
    aBooking: 'Booking',
    consultTitle: 'Book a video consultation',
    consultLede:
      'A free 30-minute video call with our team about your work. Choose a time in India time; we send you the link.',
    consultTime: 'Time',
    consultButton: 'Book the consultation',
    noTimes: 'No free times in the next two weeks. Try again tomorrow, or ask us in Support.',
    limitNote: 'You can have up to three consultations booked at a time.',
  },
  hi: {
    title: 'आपकी बुकिंग',
    lede: 'आपके लिए बुक किए गए परामर्श, निरीक्षण, दौरे और काम, सबसे पहले वाले ऊपर। कॉल से जुड़ने, समय बदलने या रद्द करने के लिए कोई एक खोलें।',
    listLabel: 'आने वाली बुकिंग',
    loadError: 'आपकी बुकिंग लोड नहीं हुईं। थोड़ी देर में पेज रीफ़्रेश करें।',
    emptyTitle: 'कुछ भी बुक नहीं है',
    emptyText: 'नीचे मुफ़्त वीडियो परामर्श बुक करें, या किसी प्रोजेक्ट से निरीक्षण माँगें।',
    aBooking: 'बुकिंग',
    consultTitle: 'वीडियो परामर्श बुक करें',
    consultLede:
      'आपके काम के बारे में हमारी टीम के साथ 30 मिनट की मुफ़्त वीडियो कॉल। भारत के समय में एक समय चुनें; हम आपको लिंक भेजेंगे।',
    consultTime: 'समय',
    consultButton: 'परामर्श बुक करें',
    noTimes:
      'अगले दो हफ़्तों में कोई खाली समय नहीं है। कल फिर कोशिश करें, या सपोर्ट में हमसे पूछें।',
    limitNote: 'एक समय में आपके तीन परामर्श तक बुक हो सकते हैं।',
  },
  kn: {
    title: 'ನಿಮ್ಮ ಬುಕಿಂಗ್‌ಗಳು',
    lede: 'ನಿಮಗಾಗಿ ಬುಕ್ ಮಾಡಿದ ಸಮಾಲೋಚನೆಗಳು, ಪರಿಶೀಲನೆಗಳು, ಭೇಟಿಗಳು ಮತ್ತು ಕೆಲಸಗಳು, ಮೊದಲು ಬರುವವು ಮೇಲೆ. ಕರೆಗೆ ಸೇರಲು, ಸಮಯ ಬದಲಿಸಲು ಅಥವಾ ರದ್ದುಗೊಳಿಸಲು ಒಂದನ್ನು ತೆರೆಯಿರಿ.',
    listLabel: 'ಮುಂಬರುವ ಬುಕಿಂಗ್‌ಗಳು',
    loadError: 'ನಿಮ್ಮ ಬುಕಿಂಗ್‌ಗಳು ಲೋಡ್ ಆಗಲಿಲ್ಲ. ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    emptyTitle: 'ಏನೂ ಬುಕ್ ಆಗಿಲ್ಲ',
    emptyText: 'ಕೆಳಗೆ ಉಚಿತ ವೀಡಿಯೊ ಸಮಾಲೋಚನೆಯನ್ನು ಬುಕ್ ಮಾಡಿ, ಅಥವಾ ಪ್ರಾಜೆಕ್ಟ್‌ನಿಂದ ಪರಿಶೀಲನೆಗೆ ಕೇಳಿ.',
    aBooking: 'ಬುಕಿಂಗ್',
    consultTitle: 'ವೀಡಿಯೊ ಸಮಾಲೋಚನೆ ಬುಕ್ ಮಾಡಿ',
    consultLede:
      'ನಿಮ್ಮ ಕೆಲಸದ ಬಗ್ಗೆ ನಮ್ಮ ತಂಡದೊಂದಿಗೆ 30 ನಿಮಿಷಗಳ ಉಚಿತ ವೀಡಿಯೊ ಕರೆ. ಭಾರತದ ಸಮಯದಲ್ಲಿ ಒಂದು ಸಮಯ ಆಯ್ಕೆಮಾಡಿ; ನಾವು ನಿಮಗೆ ಲಿಂಕ್ ಕಳುಹಿಸುತ್ತೇವೆ.',
    consultTime: 'ಸಮಯ',
    consultButton: 'ಸಮಾಲೋಚನೆ ಬುಕ್ ಮಾಡಿ',
    noTimes:
      'ಮುಂದಿನ ಎರಡು ವಾರಗಳಲ್ಲಿ ಖಾಲಿ ಸಮಯವಿಲ್ಲ. ನಾಳೆ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಸಪೋರ್ಟ್‌ನಲ್ಲಿ ನಮ್ಮನ್ನು ಕೇಳಿ.',
    limitNote: 'ಒಂದು ಬಾರಿಗೆ ನೀವು ಮೂರು ಸಮಾಲೋಚನೆಗಳವರೆಗೆ ಬುಕ್ ಮಾಡಬಹುದು.',
  },
});
