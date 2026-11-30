// Quantity calculators in words (lib/storefront/calculators.ts): titles, the facts a product lacks,
// what is wrong with the visitor's numbers, and the answer's sentence.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopCalculators = defineCatalogue('libShopCalculators', {
  en: {
    title_tiles: 'How many to buy',
    title_paint: 'How much paint',
    title_adhesive: 'How much adhesive',
    title_grout: 'How much grout',
    error_area:
      'Give the area as a number above zero, up to 10,000 sq m, with at most four decimals.',
    error_wastage: 'Give the wastage as a percentage from 0 to {max}, with at most two decimals.',
    error_coats: 'Give the coats as a whole number from 1 to {max}.',
    error_tile_size: 'Give the tile’s length, width and thickness in mm.',
    error_joint: 'Give the joint width in mm, up to 15.',
    missingCoveragePerBox: 'Coverage per box',
    missingCoveragePerLitre: 'Coverage per litre',
    missingPackLitres: 'Pack size in litres',
    missingCoveragePerBag: 'Coverage per bag',
    missingDensity: 'Density (kg per litre)',
    missingPackKg: 'Pack size in kg',
    count:
      '{n, plural, one {{count} {container, select, box {box} roll {roll} pack {pack} other {bag}}} other {{count} {container, select, box {boxes} roll {rolls} pack {packs} other {bags}}}}',
    area: '{area} {unit, select, sqm {sq m} other {sq ft}}',
    answerArea:
      'For {area}{wastage, select, yes { with {percent}% for cuts and breakage} other {}}: {count}, covering {covered} {unit, select, sqm {sq m} other {sq ft}}{withPieces, select, yes { ({pieces} pieces)} other {}}.',
    answerPaint:
      'For {area} in {coats, plural, one {# coat} other {# coats}}{wastage, select, yes { with {percent}% for cuts and breakage} other {}}: about {needed} litres, so {count} ({bought} litres).',
    answerGrout:
      'For {area}{wastage, select, yes { with {percent}% for cuts and breakage} other {}}: about {needed} kg of grout, so {count} ({bought} kg).',
  },
  hi: {
    title_tiles: 'कितने खरीदें',
    title_paint: 'कितना पेंट',
    title_adhesive: 'कितना एडहेसिव',
    title_grout: 'कितना ग्राउट',
    error_area:
      'क्षेत्रफल शून्य से ज़्यादा, 10,000 वर्ग मीटर तक की संख्या में दें, ज़्यादा से ज़्यादा चार दशमलव तक।',
    error_wastage: 'बर्बादी 0 से {max} तक के प्रतिशत में दें, ज़्यादा से ज़्यादा दो दशमलव तक।',
    error_coats: 'कोट 1 से {max} तक की पूर्ण संख्या में दें।',
    error_tile_size: 'टाइल की लंबाई, चौड़ाई और मोटाई mm में दें।',
    error_joint: 'जोड़ की चौड़ाई mm में दें, 15 तक।',
    missingCoveragePerBox: 'प्रति बॉक्स कवरेज',
    missingCoveragePerLitre: 'प्रति लीटर कवरेज',
    missingPackLitres: 'लीटर में पैक का आकार',
    missingCoveragePerBag: 'प्रति बैग कवरेज',
    missingDensity: 'घनत्व (kg प्रति लीटर)',
    missingPackKg: 'kg में पैक का आकार',
    count:
      '{n, plural, one {{count} {container, select, box {बॉक्स} roll {रोल} pack {पैक} other {बैग}}} other {{count} {container, select, box {बॉक्स} roll {रोल} pack {पैक} other {बैग}}}}',
    area: '{area} {unit, select, sqm {वर्ग मीटर} other {वर्ग फ़ुट}}',
    answerArea:
      '{area}{wastage, select, yes { और कटाई व टूट-फूट के लिए {percent}%} other {}} के लिए: {count}, जो {covered} {unit, select, sqm {वर्ग मीटर} other {वर्ग फ़ुट}} ढकते हैं{withPieces, select, yes { ({pieces} पीस)} other {}}।',
    answerPaint:
      '{area} में {coats, plural, one {# कोट} other {# कोट}}{wastage, select, yes { और कटाई व टूट-फूट के लिए {percent}%} other {}} के लिए: लगभग {needed} लीटर, यानी {count} ({bought} लीटर)।',
    answerGrout:
      '{area}{wastage, select, yes { और कटाई व टूट-फूट के लिए {percent}%} other {}} के लिए: लगभग {needed} kg ग्राउट, यानी {count} ({bought} kg)।',
  },
  kn: {
    title_tiles: 'ಎಷ್ಟು ಖರೀದಿಸಬೇಕು',
    title_paint: 'ಎಷ್ಟು ಬಣ್ಣ',
    title_adhesive: 'ಎಷ್ಟು ಅಂಟು',
    title_grout: 'ಎಷ್ಟು ಗ್ರೌಟ್',
    error_area:
      'ವಿಸ್ತೀರ್ಣವನ್ನು ಸೊನ್ನೆಗಿಂತ ಹೆಚ್ಚು, 10,000 ಚದರ ಮೀಟರ್‌ವರೆಗಿನ ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ, ಗರಿಷ್ಠ ನಾಲ್ಕು ದಶಮಾಂಶಗಳೊಂದಿಗೆ.',
    error_wastage: 'ವ್ಯರ್ಥವನ್ನು 0 ರಿಂದ {max} ವರೆಗಿನ ಶೇಕಡಾದಲ್ಲಿ ನೀಡಿ, ಗರಿಷ್ಠ ಎರಡು ದಶಮಾಂಶಗಳೊಂದಿಗೆ.',
    error_coats: 'ಕೋಟ್‌ಗಳನ್ನು 1 ರಿಂದ {max} ವರೆಗಿನ ಪೂರ್ಣ ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ.',
    error_tile_size: 'ಟೈಲ್‌ನ ಉದ್ದ, ಅಗಲ ಮತ್ತು ದಪ್ಪವನ್ನು mm ನಲ್ಲಿ ನೀಡಿ.',
    error_joint: 'ಜೋಡಣೆಯ ಅಗಲವನ್ನು mm ನಲ್ಲಿ ನೀಡಿ, 15 ವರೆಗೆ.',
    missingCoveragePerBox: 'ಪ್ರತಿ ಪೆಟ್ಟಿಗೆಯ ವ್ಯಾಪ್ತಿ',
    missingCoveragePerLitre: 'ಪ್ರತಿ ಲೀಟರ್‌ನ ವ್ಯಾಪ್ತಿ',
    missingPackLitres: 'ಲೀಟರ್‌ಗಳಲ್ಲಿ ಪ್ಯಾಕ್ ಗಾತ್ರ',
    missingCoveragePerBag: 'ಪ್ರತಿ ಚೀಲದ ವ್ಯಾಪ್ತಿ',
    missingDensity: 'ಸಾಂದ್ರತೆ (ಪ್ರತಿ ಲೀಟರ್‌ಗೆ kg)',
    missingPackKg: 'kg ನಲ್ಲಿ ಪ್ಯಾಕ್ ಗಾತ್ರ',
    count:
      '{n, plural, one {{count} {container, select, box {ಪೆಟ್ಟಿಗೆ} roll {ರೋಲ್} pack {ಪ್ಯಾಕ್} other {ಚೀಲ}}} other {{count} {container, select, box {ಪೆಟ್ಟಿಗೆಗಳು} roll {ರೋಲ್‌ಗಳು} pack {ಪ್ಯಾಕ್‌ಗಳು} other {ಚೀಲಗಳು}}}}',
    area: '{area} {unit, select, sqm {ಚದರ ಮೀಟರ್} other {ಚದರ ಅಡಿ}}',
    answerArea:
      '{area}{wastage, select, yes { ಮತ್ತು ಕತ್ತರಿಸುವಿಕೆ ಹಾಗೂ ಒಡೆಯುವಿಕೆಗೆ {percent}%} other {}} ಗೆ: {count}, ಇದು {covered} {unit, select, sqm {ಚದರ ಮೀಟರ್} other {ಚದರ ಅಡಿ}} ಆವರಿಸುತ್ತದೆ{withPieces, select, yes { ({pieces} ತುಂಡುಗಳು)} other {}}.',
    answerPaint:
      '{area} ಗೆ {coats, plural, one {# ಕೋಟ್‌ನಲ್ಲಿ} other {# ಕೋಟ್‌ಗಳಲ್ಲಿ}}{wastage, select, yes { ಮತ್ತು ಕತ್ತರಿಸುವಿಕೆ ಹಾಗೂ ಒಡೆಯುವಿಕೆಗೆ {percent}%} other {}}: ಸುಮಾರು {needed} ಲೀಟರ್, ಅಂದರೆ {count} ({bought} ಲೀಟರ್).',
    answerGrout:
      '{area}{wastage, select, yes { ಮತ್ತು ಕತ್ತರಿಸುವಿಕೆ ಹಾಗೂ ಒಡೆಯುವಿಕೆಗೆ {percent}%} other {}} ಗೆ: ಸುಮಾರು {needed} kg ಗ್ರೌಟ್, ಅಂದರೆ {count} ({bought} kg).',
  },
});
