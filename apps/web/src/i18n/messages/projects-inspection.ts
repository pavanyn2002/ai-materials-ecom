// The site inspection report's page and component, and the project's documents list
// (account/projects/[id]/inspection-report, components/account/inspection-report, project-documents,
// which links the quote and contract versions, TP-04).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsInspection = defineCatalogue('projectsInspection', {
  en: {
    yourProject: 'Your project',
    notReady:
      'Your inspection report is not ready yet. Our inspector writes it up after the site visit and checks it before it reaches you; we will let you know as soon as it is ready.',
    backToProject: 'Back to your project',
    downloadPdf: 'Download PDF',
    pdfPreparing: 'The PDF is being prepared; check back shortly.',
    size: 'Size (length × width × height)',
    floorArea: 'Floor area',
    roomPhotos: 'Photos of the {room}',
    roomPhoto: '{room}, photo {n} of {total}',
    whatWeSaw: 'What we saw',
    whatWeRecommend: 'What we recommend',
    summaryTitle: 'Summary',
    overallCondition: 'Overall condition: <b>{condition}</b>',
    roomsTitle: 'Room by room',
    roomsNote:
      'Sizes are as our inspector measured them on site; floor areas are worked out from them.',
    nextSteps: 'Next steps',
    documentsTitle: 'Documents',
    viewReport: 'View report',
    contractPdf: 'Contract, version {version} (PDF)',
    versionHistory: 'All quote and contract versions',
    allFiles: 'All files of this project',
  },
  hi: {
    yourProject: 'आपका प्रोजेक्ट',
    notReady:
      'आपकी निरीक्षण रिपोर्ट अभी तैयार नहीं है। हमारे निरीक्षक साइट पर जाने के बाद इसे लिखते हैं और आप तक पहुँचने से पहले इसकी जाँच करते हैं; तैयार होते ही हम आपको बता देंगे।',
    backToProject: 'अपने प्रोजेक्ट पर वापस जाएँ',
    downloadPdf: 'PDF डाउनलोड करें',
    pdfPreparing: 'PDF तैयार की जा रही है; थोड़ी देर में फिर देखें।',
    size: 'आकार (लंबाई × चौड़ाई × ऊँचाई)',
    floorArea: 'फ़र्श का क्षेत्रफल',
    roomPhotos: '{room} की फ़ोटो',
    roomPhoto: '{room}, {total} में से फ़ोटो {n}',
    whatWeSaw: 'हमने क्या देखा',
    whatWeRecommend: 'हमारी सलाह',
    summaryTitle: 'सारांश',
    overallCondition: 'कुल हालत: <b>{condition}</b>',
    roomsTitle: 'कमरे के हिसाब से',
    roomsNote:
      'आकार वैसे ही हैं जैसे हमारे निरीक्षक ने साइट पर नापे; फ़र्श का क्षेत्रफल उन्हीं से निकाला गया है।',
    nextSteps: 'अगले कदम',
    documentsTitle: 'दस्तावेज़',
    viewReport: 'रिपोर्ट देखें',
    contractPdf: 'अनुबंध, संस्करण {version} (PDF)',
    versionHistory: 'कोटेशन और अनुबंध के सभी संस्करण',
    allFiles: 'इस प्रोजेक्ट की सभी फ़ाइलें',
  },
  kn: {
    yourProject: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್',
    notReady:
      'ನಿಮ್ಮ ಪರಿಶೀಲನಾ ವರದಿ ಇನ್ನೂ ಸಿದ್ಧವಾಗಿಲ್ಲ. ನಮ್ಮ ಪರಿಶೀಲಕರು ಸೈಟ್ ಭೇಟಿಯ ನಂತರ ಅದನ್ನು ಬರೆಯುತ್ತಾರೆ ಮತ್ತು ನಿಮಗೆ ತಲುಪುವ ಮೊದಲು ಪರಿಶೀಲಿಸುತ್ತಾರೆ; ಸಿದ್ಧವಾದ ತಕ್ಷಣ ನಾವು ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ.',
    backToProject: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಹಿಂತಿರುಗಿ',
    downloadPdf: 'PDF ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
    pdfPreparing: 'PDF ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ನೋಡಿ.',
    size: 'ಅಳತೆ (ಉದ್ದ × ಅಗಲ × ಎತ್ತರ)',
    floorArea: 'ನೆಲದ ವಿಸ್ತೀರ್ಣ',
    roomPhotos: '{room} ನ ಫೋಟೋಗಳು',
    roomPhoto: '{room}, {total} ರಲ್ಲಿ ಫೋಟೋ {n}',
    whatWeSaw: 'ನಾವು ಕಂಡದ್ದು',
    whatWeRecommend: 'ನಮ್ಮ ಸಲಹೆ',
    summaryTitle: 'ಸಾರಾಂಶ',
    overallCondition: 'ಒಟ್ಟಾರೆ ಸ್ಥಿತಿ: <b>{condition}</b>',
    roomsTitle: 'ಕೊಠಡಿವಾರು',
    roomsNote:
      'ಅಳತೆಗಳು ನಮ್ಮ ಪರಿಶೀಲಕರು ಸೈಟ್‌ನಲ್ಲಿ ಅಳೆದಂತೆಯೇ ಇವೆ; ನೆಲದ ವಿಸ್ತೀರ್ಣವನ್ನು ಅವುಗಳಿಂದ ಲೆಕ್ಕಹಾಕಲಾಗಿದೆ.',
    nextSteps: 'ಮುಂದಿನ ಹಂತಗಳು',
    documentsTitle: 'ದಾಖಲೆಗಳು',
    viewReport: 'ವರದಿ ನೋಡಿ',
    contractPdf: 'ಒಪ್ಪಂದ, ಆವೃತ್ತಿ {version} (PDF)',
    versionHistory: 'ಎಲ್ಲಾ ಕೊಟೇಶನ್ ಮತ್ತು ಒಪ್ಪಂದದ ಆವೃತ್ತಿಗಳು',
    allFiles: 'ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಎಲ್ಲಾ ಫೈಲ್‌ಗಳು',
  },
});
