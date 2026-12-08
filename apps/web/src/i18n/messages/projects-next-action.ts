// The one next action on the project home (components/account/next-action): what to do or know
// now, in words, and the control that does it.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsNextAction = defineCatalogue('projectsNextAction', {
  en: {
    waiting: 'Waiting for you',
    nothingNeeded: 'Nothing needed from you now',
    inspectionPendingTitle: 'We will call you to book the site inspection',
    inspectionPendingBody:
      'Someone from our team measures and photographs the site, so contractors quote for the same work. Want to talk first? Book a video consultation below.',
    inspectionBookedTitle: 'Site inspection on {when}',
    inspectionBookedBody:
      'Our inspector will call before arriving. Contractors quote from their report.',
    quotesPendingTitle: 'Contractors are preparing their quotes',
    quotesPendingBody: 'We will tell you as each one arrives, and you compare them side by side.',
    compareTitle: '{n, plural, one {# quote} other {# quotes}} to compare',
    compareBody: 'See the quotes line by line, with the differences marked, and accept one.',
    compareButton: 'Compare quotes',
    chooseTitle: 'Choose your contractor',
    chooseBody: 'Your package price is fixed. Pick one of the checked contractors we invited.',
    choosePlan: 'You pay in stages, each held until you approve it: {plan}.',
    contractor: 'Contractor',
    startOn: 'Start on',
    chooseButton: 'Choose and draw up the contract',
    preparingTitle: 'Your contract is being prepared',
    preparingBody: 'It takes a few seconds. Then you sign it online.',
    signTitle: 'Sign the contract',
    signTitleVersion: 'Sign the contract (version {version})',
    signBody:
      'Read it first: it lists the work, the price and the payment milestones. Nothing is paid until you and the contractor have both signed.',
    signButton: 'Sign online',
    readContract: 'Read the contract (PDF)',
    declinedTitle: 'The contract was declined',
    declinedBody:
      'Nothing has been paid on it. The contractor can propose a new version, or you can cancel the project below.',
    changeMore: 'The contractor proposes a change: {amount} more',
    changeLess: 'The contractor proposes a change: {amount} less',
    changePlan:
      'The new price is {price}. Paid milestones stay as they are; the rest become {plan}.',
    acceptChange: 'Accept the change',
    rejectChange: 'Reject it',
    approveTitle: 'Check and approve: {milestone}',
    aMilestone: 'a milestone',
    approveBody: 'The contractor says this stage is done; see their photos below.',
    approveBodyAuto:
      'The contractor says this stage is done; see their photos below. If you do nothing, {amount} goes to them by itself on {when}.',
    theMoney: 'the money',
    approveButton: 'Approve and release {amount}',
    notRight: 'Something is not right',
    whatWrong: 'What is wrong?',
    raiseIssue: 'Raise an issue and hold the money',
    reviewTitle: 'We are reviewing your issue',
    reviewBody:
      'The money for {milestone} stays held until it is settled. Our team will call you; you can also write below.',
    thisMilestone: 'this milestone',
    vendorSignTitle: 'Waiting for the contractor to sign',
    vendorSignBody:
      'You have signed. Once they do, you pay the first milestone into the held account.',
    transferTitle:
      'Send {amount} {escrow, select, yes {into the project’s escrow account} other {by bank transfer}}',
    transferBody:
      'For {milestone}, before the account closes on {closes}. Each transfer is matched by itself.',
    transferButton: 'See the account details',
    confirmingTitle: 'Confirming your payment',
    confirmingBody: 'For {milestone}. If you closed the payment page, open it again.',
    openAgain: 'Open the payment again',
    lenderTitle: 'Your lender is paying this',
    lenderBody:
      'For {milestone}. It shows as paid once their transfer arrives; there is nothing for you to do.',
    fundTitle: 'Pay {amount} for {milestone}',
    nextMilestone: 'the next milestone',
    fundBody:
      'It is held, not paid to the contractor. It goes to them only when you approve the work.',
    fundBodyDue:
      'It is held, not paid to the contractor. It goes to them only when you approve the work, due by {date}.',
    fundButton: 'Pay {amount} into the held account',
    transferFundButton: 'Pay by bank transfer (NEFT, RTGS, IMPS or UPI)',
    // consumer-protection-2026.md CP7: a transfer asks a different amount; say so before paying.
    transferNoCredit:
      'A bank transfer pays the milestone and the fee without the inspection credit, which only the online payment takes off.',
    workTitle: 'Work under way: {milestone}',
    currentMilestone: 'current milestone',
    workBody: 'You approve it when the contractor marks it done. Daily updates appear below.',
    workBodyHeld:
      '{amount} is held for it. You approve it when the contractor marks it done. Daily updates appear below.',
    completedTitle: 'Your project is complete',
    completedBody: 'Every milestone has been paid, including the handover. Thank you.',
    reviewWork: 'Review the work',
  },
  hi: {
    waiting: 'आपका इंतज़ार है',
    nothingNeeded: 'अभी आपको कुछ नहीं करना है',
    inspectionPendingTitle: 'साइट निरीक्षण बुक करने के लिए हम आपको कॉल करेंगे',
    inspectionPendingBody:
      'हमारी टीम का कोई सदस्य साइट को नापता है और उसकी फ़ोटो लेता है, ताकि सभी ठेकेदार एक ही काम के लिए कोटेशन दें। पहले बात करना चाहते हैं? नीचे वीडियो परामर्श बुक करें।',
    inspectionBookedTitle: '{when} को साइट निरीक्षण',
    inspectionBookedBody:
      'हमारे निरीक्षक आने से पहले कॉल करेंगे। ठेकेदार उनकी रिपोर्ट के आधार पर कोटेशन देते हैं।',
    quotesPendingTitle: 'ठेकेदार अपने कोटेशन तैयार कर रहे हैं',
    quotesPendingBody: 'हर कोटेशन आते ही हम आपको बताएँगे, और आप उन्हें साथ-साथ रखकर तुलना करेंगे।',
    compareTitle: 'तुलना के लिए {n, plural, one {# कोटेशन} other {# कोटेशन}}',
    compareBody: 'कोटेशन को लाइन-दर-लाइन देखें, अंतर चिह्नित हैं, और एक स्वीकार करें।',
    compareButton: 'कोटेशन की तुलना करें',
    chooseTitle: 'अपना ठेकेदार चुनें',
    chooseBody: 'आपके पैकेज की कीमत तय है। हमारे बुलाए जाँचे-परखे ठेकेदारों में से एक चुनें।',
    choosePlan: 'आप चरणों में भुगतान करते हैं, हर चरण आपकी मंज़ूरी तक रोका जाता है: {plan}।',
    contractor: 'ठेकेदार',
    startOn: 'शुरू करने की तारीख',
    chooseButton: 'चुनें और अनुबंध तैयार करवाएँ',
    preparingTitle: 'आपका अनुबंध तैयार हो रहा है',
    preparingBody: 'इसमें कुछ सेकंड लगते हैं। फिर आप इस पर ऑनलाइन हस्ताक्षर करेंगे।',
    signTitle: 'अनुबंध पर हस्ताक्षर करें',
    signTitleVersion: 'अनुबंध पर हस्ताक्षर करें (संस्करण {version})',
    signBody:
      'पहले इसे पढ़ें: इसमें काम, कीमत और भुगतान के माइलस्टोन लिखे हैं। जब तक आप और ठेकेदार दोनों हस्ताक्षर नहीं कर देते, कोई भुगतान नहीं होता।',
    signButton: 'ऑनलाइन हस्ताक्षर करें',
    readContract: 'अनुबंध पढ़ें (PDF)',
    declinedTitle: 'अनुबंध अस्वीकार कर दिया गया',
    declinedBody:
      'इस पर कोई भुगतान नहीं हुआ है। ठेकेदार नया संस्करण भेज सकता है, या आप नीचे प्रोजेक्ट रद्द कर सकते हैं।',
    changeMore: 'ठेकेदार एक बदलाव का प्रस्ताव दे रहा है: {amount} ज़्यादा',
    changeLess: 'ठेकेदार एक बदलाव का प्रस्ताव दे रहा है: {amount} कम',
    changePlan:
      'नई कीमत {price} है। जिन माइलस्टोन का भुगतान हो चुका है वे वैसे ही रहेंगे; बाकी इस तरह होंगे: {plan}।',
    acceptChange: 'बदलाव स्वीकार करें',
    rejectChange: 'इसे अस्वीकार करें',
    approveTitle: 'जाँचें और मंज़ूरी दें: {milestone}',
    aMilestone: 'एक माइलस्टोन',
    approveBody: 'ठेकेदार का कहना है कि यह चरण पूरा हो गया है; नीचे उनकी फ़ोटो देखें।',
    approveBodyAuto:
      'ठेकेदार का कहना है कि यह चरण पूरा हो गया है; नीचे उनकी फ़ोटो देखें। अगर आप कुछ नहीं करते, तो {amount} {when} को अपने-आप उन्हें चला जाएगा।',
    theMoney: 'पैसा',
    approveButton: 'मंज़ूरी दें और {amount} जारी करें',
    notRight: 'कुछ ठीक नहीं है',
    whatWrong: 'क्या गलत है?',
    raiseIssue: 'समस्या बताएँ और पैसा रोकें',
    reviewTitle: 'हम आपकी समस्या देख रहे हैं',
    reviewBody:
      '{milestone} का पैसा मामला सुलझने तक रोका रहेगा। हमारी टीम आपको कॉल करेगी; आप नीचे लिख भी सकते हैं।',
    thisMilestone: 'इस माइलस्टोन',
    vendorSignTitle: 'ठेकेदार के हस्ताक्षर का इंतज़ार',
    vendorSignBody:
      'आपने हस्ताक्षर कर दिए हैं। उनके हस्ताक्षर होते ही आप पहले माइलस्टोन का पैसा रोके गए खाते में जमा करेंगे।',
    transferTitle:
      '{amount} {escrow, select, yes {प्रोजेक्ट के एस्क्रो खाते में भेजें} other {बैंक ट्रांसफ़र से भेजें}}',
    transferBody:
      '{milestone} के लिए, खाता {closes} को बंद होने से पहले। हर ट्रांसफ़र अपने-आप मिलाया जाता है।',
    transferButton: 'खाते की जानकारी देखें',
    confirmingTitle: 'आपके भुगतान की पुष्टि हो रही है',
    confirmingBody: '{milestone} के लिए। अगर आपने भुगतान पेज बंद कर दिया था, तो उसे फिर से खोलें।',
    openAgain: 'भुगतान फिर से खोलें',
    lenderTitle: 'आपका ऋणदाता इसका भुगतान कर रहा है',
    lenderBody:
      '{milestone} के लिए। उनका ट्रांसफ़र पहुँचते ही यह भुगतान किया हुआ दिखेगा; आपको कुछ नहीं करना है।',
    fundTitle: '{milestone} के लिए {amount} चुकाएँ',
    nextMilestone: 'अगले माइलस्टोन',
    fundBody:
      'यह पैसा रोका जाता है, ठेकेदार को नहीं दिया जाता। यह उन्हें तभी मिलता है जब आप काम को मंज़ूरी देते हैं।',
    fundBodyDue:
      'यह पैसा रोका जाता है, ठेकेदार को नहीं दिया जाता। यह उन्हें तभी मिलता है जब आप काम को मंज़ूरी देते हैं, {date} तक देय।',
    fundButton: '{amount} रोके गए खाते में चुकाएँ',
    transferFundButton: 'बैंक ट्रांसफ़र से चुकाएँ (NEFT, RTGS, IMPS या UPI)',
    transferNoCredit:
      'बैंक ट्रांसफ़र से माइलस्टोन और शुल्क चुकाए जाते हैं, निरीक्षण क्रेडिट के बिना, जिसे केवल ऑनलाइन भुगतान घटाता है।',
    workTitle: 'काम चल रहा है: {milestone}',
    currentMilestone: 'मौजूदा माइलस्टोन',
    workBody: 'जब ठेकेदार इसे पूरा बताए, तब आप इसे मंज़ूरी देते हैं। रोज़ के अपडेट नीचे दिखते हैं।',
    workBodyHeld:
      'इसके लिए {amount} रोका गया है। जब ठेकेदार इसे पूरा बताए, तब आप इसे मंज़ूरी देते हैं। रोज़ के अपडेट नीचे दिखते हैं।',
    completedTitle: 'आपका प्रोजेक्ट पूरा हो गया',
    completedBody: 'हैंडओवर समेत हर माइलस्टोन का भुगतान हो चुका है। धन्यवाद।',
    reviewWork: 'काम की समीक्षा करें',
  },
  kn: {
    waiting: 'ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ',
    nothingNeeded: 'ಸದ್ಯಕ್ಕೆ ನೀವು ಏನೂ ಮಾಡಬೇಕಿಲ್ಲ',
    inspectionPendingTitle: 'ಸೈಟ್ ಪರಿಶೀಲನೆ ಬುಕ್ ಮಾಡಲು ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ',
    inspectionPendingBody:
      'ನಮ್ಮ ತಂಡದ ಒಬ್ಬರು ಸೈಟ್ ಅನ್ನು ಅಳೆದು ಫೋಟೋ ತೆಗೆಯುತ್ತಾರೆ, ಹಾಗಾಗಿ ಗುತ್ತಿಗೆದಾರರು ಒಂದೇ ಕೆಲಸಕ್ಕೆ ಕೊಟೇಶನ್ ನೀಡುತ್ತಾರೆ. ಮೊದಲು ಮಾತನಾಡಬೇಕೇ? ಕೆಳಗೆ ವೀಡಿಯೊ ಸಮಾಲೋಚನೆ ಬುಕ್ ಮಾಡಿ.',
    inspectionBookedTitle: '{when} ರಂದು ಸೈಟ್ ಪರಿಶೀಲನೆ',
    inspectionBookedBody:
      'ನಮ್ಮ ಪರಿಶೀಲಕರು ಬರುವ ಮೊದಲು ಕರೆ ಮಾಡುತ್ತಾರೆ. ಗುತ್ತಿಗೆದಾರರು ಅವರ ವರದಿಯ ಆಧಾರದಲ್ಲಿ ಕೊಟೇಶನ್ ನೀಡುತ್ತಾರೆ.',
    quotesPendingTitle: 'ಗುತ್ತಿಗೆದಾರರು ತಮ್ಮ ಕೊಟೇಶನ್‌ಗಳನ್ನು ಸಿದ್ಧಪಡಿಸುತ್ತಿದ್ದಾರೆ',
    quotesPendingBody:
      'ಪ್ರತಿಯೊಂದು ಬಂದಾಗಲೂ ನಾವು ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ, ಮತ್ತು ನೀವು ಅವುಗಳನ್ನು ಅಕ್ಕಪಕ್ಕ ಇಟ್ಟು ಹೋಲಿಸುತ್ತೀರಿ.',
    compareTitle: 'ಹೋಲಿಸಲು {n, plural, one {# ಕೊಟೇಶನ್} other {# ಕೊಟೇಶನ್‌ಗಳು}}',
    compareBody:
      'ಕೊಟೇಶನ್‌ಗಳನ್ನು ಸಾಲು ಸಾಲಾಗಿ ನೋಡಿ, ವ್ಯತ್ಯಾಸಗಳನ್ನು ಗುರುತಿಸಲಾಗಿದೆ, ಮತ್ತು ಒಂದನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    compareButton: 'ಕೊಟೇಶನ್‌ಗಳನ್ನು ಹೋಲಿಸಿ',
    chooseTitle: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರನ್ನು ಆರಿಸಿ',
    chooseBody:
      'ನಿಮ್ಮ ಪ್ಯಾಕೇಜ್ ಬೆಲೆ ನಿಗದಿಯಾಗಿದೆ. ನಾವು ಆಹ್ವಾನಿಸಿದ ಪರಿಶೀಲಿತ ಗುತ್ತಿಗೆದಾರರಲ್ಲಿ ಒಬ್ಬರನ್ನು ಆರಿಸಿ.',
    choosePlan:
      'ನೀವು ಹಂತಗಳಲ್ಲಿ ಪಾವತಿಸುತ್ತೀರಿ, ಪ್ರತಿಯೊಂದನ್ನೂ ನೀವು ಅನುಮೋದಿಸುವವರೆಗೆ ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ: {plan}.',
    contractor: 'ಗುತ್ತಿಗೆದಾರರು',
    startOn: 'ಆರಂಭಿಸುವ ದಿನಾಂಕ',
    chooseButton: 'ಆರಿಸಿ ಮತ್ತು ಒಪ್ಪಂದ ಸಿದ್ಧಪಡಿಸಿ',
    preparingTitle: 'ನಿಮ್ಮ ಒಪ್ಪಂದ ಸಿದ್ಧವಾಗುತ್ತಿದೆ',
    preparingBody: 'ಇದಕ್ಕೆ ಕೆಲವು ಸೆಕೆಂಡುಗಳು ಬೇಕು. ನಂತರ ನೀವು ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಸಹಿ ಮಾಡುತ್ತೀರಿ.',
    signTitle: 'ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿ',
    signTitleVersion: 'ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿ (ಆವೃತ್ತಿ {version})',
    signBody:
      'ಮೊದಲು ಇದನ್ನು ಓದಿ: ಇದರಲ್ಲಿ ಕೆಲಸ, ಬೆಲೆ ಮತ್ತು ಪಾವತಿಯ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗಳಿವೆ. ನೀವು ಮತ್ತು ಗುತ್ತಿಗೆದಾರರು ಇಬ್ಬರೂ ಸಹಿ ಮಾಡುವವರೆಗೆ ಏನನ್ನೂ ಪಾವತಿಸಲಾಗುವುದಿಲ್ಲ.',
    signButton: 'ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಸಹಿ ಮಾಡಿ',
    readContract: 'ಒಪ್ಪಂದ ಓದಿ (PDF)',
    declinedTitle: 'ಒಪ್ಪಂದವನ್ನು ನಿರಾಕರಿಸಲಾಗಿದೆ',
    declinedBody:
      'ಇದರ ಮೇಲೆ ಏನನ್ನೂ ಪಾವತಿಸಲಾಗಿಲ್ಲ. ಗುತ್ತಿಗೆದಾರರು ಹೊಸ ಆವೃತ್ತಿಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಬಹುದು, ಅಥವಾ ನೀವು ಕೆಳಗೆ ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದುಮಾಡಬಹುದು.',
    changeMore: 'ಗುತ್ತಿಗೆದಾರರು ಒಂದು ಬದಲಾವಣೆಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಿದ್ದಾರೆ: {amount} ಹೆಚ್ಚು',
    changeLess: 'ಗುತ್ತಿಗೆದಾರರು ಒಂದು ಬದಲಾವಣೆಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಿದ್ದಾರೆ: {amount} ಕಡಿಮೆ',
    changePlan:
      'ಹೊಸ ಬೆಲೆ {price}. ಪಾವತಿಯಾದ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗಳು ಹಾಗೆಯೇ ಇರುತ್ತವೆ; ಉಳಿದವು ಹೀಗಾಗುತ್ತವೆ: {plan}.',
    acceptChange: 'ಬದಲಾವಣೆಯನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ',
    rejectChange: 'ಇದನ್ನು ನಿರಾಕರಿಸಿ',
    approveTitle: 'ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಅನುಮೋದಿಸಿ: {milestone}',
    aMilestone: 'ಒಂದು ಮೈಲ್‌ಸ್ಟೋನ್',
    approveBody: 'ಈ ಹಂತ ಮುಗಿದಿದೆ ಎಂದು ಗುತ್ತಿಗೆದಾರರು ಹೇಳುತ್ತಾರೆ; ಕೆಳಗೆ ಅವರ ಫೋಟೋಗಳನ್ನು ನೋಡಿ.',
    approveBodyAuto:
      'ಈ ಹಂತ ಮುಗಿದಿದೆ ಎಂದು ಗುತ್ತಿಗೆದಾರರು ಹೇಳುತ್ತಾರೆ; ಕೆಳಗೆ ಅವರ ಫೋಟೋಗಳನ್ನು ನೋಡಿ. ನೀವು ಏನೂ ಮಾಡದಿದ್ದರೆ, {amount} {when} ರಂದು ತಾನಾಗಿಯೇ ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    theMoney: 'ಹಣ',
    approveButton: 'ಅನುಮೋದಿಸಿ ಮತ್ತು {amount} ಬಿಡುಗಡೆ ಮಾಡಿ',
    notRight: 'ಏನೋ ಸರಿಯಿಲ್ಲ',
    whatWrong: 'ಏನು ತಪ್ಪಾಗಿದೆ?',
    raiseIssue: 'ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿ ಮತ್ತು ಹಣವನ್ನು ತಡೆಹಿಡಿಯಿರಿ',
    reviewTitle: 'ನಿಮ್ಮ ಸಮಸ್ಯೆಯನ್ನು ನಾವು ಪರಿಶೀಲಿಸುತ್ತಿದ್ದೇವೆ',
    reviewBody:
      '{milestone} ಗಾಗಿ ಹಣ ಇದು ಬಗೆಹರಿಯುವವರೆಗೆ ತಡೆಹಿಡಿದಿರುತ್ತದೆ. ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತದೆ; ನೀವು ಕೆಳಗೆ ಬರೆಯಲೂ ಬಹುದು.',
    thisMilestone: 'ಈ ಮೈಲ್‌ಸ್ಟೋನ್',
    vendorSignTitle: 'ಗುತ್ತಿಗೆದಾರರ ಸಹಿಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ',
    vendorSignBody:
      'ನೀವು ಸಹಿ ಮಾಡಿದ್ದೀರಿ. ಅವರು ಸಹಿ ಮಾಡಿದ ನಂತರ, ನೀವು ಮೊದಲ ಮೈಲ್‌ಸ್ಟೋನ್ ಹಣವನ್ನು ತಡೆಹಿಡಿಯುವ ಖಾತೆಗೆ ಪಾವತಿಸುತ್ತೀರಿ.',
    transferTitle:
      '{amount} {escrow, select, yes {ಪ್ರಾಜೆಕ್ಟ್‌ನ ಎಸ್ಕ್ರೋ ಖಾತೆಗೆ ಕಳುಹಿಸಿ} other {ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಕಳುಹಿಸಿ}}',
    transferBody:
      '{milestone} ಗಾಗಿ, ಖಾತೆ {closes} ರಂದು ಮುಚ್ಚುವ ಮೊದಲು. ಪ್ರತಿ ವರ್ಗಾವಣೆಯನ್ನು ತಾನಾಗಿಯೇ ಹೊಂದಿಸಲಾಗುತ್ತದೆ.',
    transferButton: 'ಖಾತೆಯ ವಿವರಗಳನ್ನು ನೋಡಿ',
    confirmingTitle: 'ನಿಮ್ಮ ಪಾವತಿಯನ್ನು ದೃಢೀಕರಿಸಲಾಗುತ್ತಿದೆ',
    confirmingBody: '{milestone} ಗಾಗಿ. ನೀವು ಪಾವತಿ ಪುಟವನ್ನು ಮುಚ್ಚಿದ್ದರೆ, ಅದನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ.',
    openAgain: 'ಪಾವತಿಯನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ',
    lenderTitle: 'ನಿಮ್ಮ ಸಾಲದಾತರು ಇದನ್ನು ಪಾವತಿಸುತ್ತಿದ್ದಾರೆ',
    lenderBody:
      '{milestone} ಗಾಗಿ. ಅವರ ವರ್ಗಾವಣೆ ತಲುಪಿದ ಕೂಡಲೇ ಇದು ಪಾವತಿಯಾಗಿದೆ ಎಂದು ತೋರಿಸುತ್ತದೆ; ನೀವು ಏನೂ ಮಾಡಬೇಕಾಗಿಲ್ಲ.',
    fundTitle: '{milestone} ಗಾಗಿ {amount} ಪಾವತಿಸಿ',
    nextMilestone: 'ಮುಂದಿನ ಮೈಲ್‌ಸ್ಟೋನ್',
    fundBody:
      'ಇದನ್ನು ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ, ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಸಲಾಗುವುದಿಲ್ಲ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಇದು ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
    fundBodyDue:
      'ಇದನ್ನು ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ, ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಸಲಾಗುವುದಿಲ್ಲ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಇದು ಅವರಿಗೆ ಹೋಗುತ್ತದೆ, {date} ರೊಳಗೆ ಪಾವತಿಸಬೇಕು.',
    fundButton: '{amount} ತಡೆಹಿಡಿಯುವ ಖಾತೆಗೆ ಪಾವತಿಸಿ',
    transferFundButton: 'ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಪಾವತಿಸಿ (NEFT, RTGS, IMPS ಅಥವಾ UPI)',
    transferNoCredit:
      'ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆ ಮೈಲ್‌ಸ್ಟೋನ್ ಮತ್ತು ಶುಲ್ಕವನ್ನು ತಪಾಸಣೆ ಕ್ರೆಡಿಟ್ ಇಲ್ಲದೆ ಪಾವತಿಸುತ್ತದೆ; ಆ ಕ್ರೆಡಿಟ್ ಅನ್ನು ಆನ್‌ಲೈನ್ ಪಾವತಿ ಮಾತ್ರ ಕಳೆಯುತ್ತದೆ.',
    workTitle: 'ಕೆಲಸ ನಡೆಯುತ್ತಿದೆ: {milestone}',
    currentMilestone: 'ಪ್ರಸ್ತುತ ಮೈಲ್‌ಸ್ಟೋನ್',
    workBody:
      'ಗುತ್ತಿಗೆದಾರರು ಇದನ್ನು ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದಾಗ ನೀವು ಅನುಮೋದಿಸುತ್ತೀರಿ. ದೈನಂದಿನ ಅಪ್‌ಡೇಟ್‌ಗಳು ಕೆಳಗೆ ಕಾಣಿಸುತ್ತವೆ.',
    workBodyHeld:
      'ಇದಕ್ಕಾಗಿ {amount} ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಗುತ್ತಿಗೆದಾರರು ಇದನ್ನು ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದಾಗ ನೀವು ಅನುಮೋದಿಸುತ್ತೀರಿ. ದೈನಂದಿನ ಅಪ್‌ಡೇಟ್‌ಗಳು ಕೆಳಗೆ ಕಾಣಿಸುತ್ತವೆ.',
    completedTitle: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ',
    completedBody: 'ಹಸ್ತಾಂತರ ಸೇರಿದಂತೆ ಪ್ರತಿ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗೂ ಪಾವತಿಯಾಗಿದೆ. ಧನ್ಯವಾದಗಳು.',
    reviewWork: 'ಕೆಲಸವನ್ನು ವಿಮರ್ಶಿಸಿ',
  },
});
