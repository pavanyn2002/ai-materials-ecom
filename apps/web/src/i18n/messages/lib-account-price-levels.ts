// Sellers' price levels in the cart and at checkout (lib/account/price-levels.ts; price-levels.md
// L4, L7): why a line costs what it does, and what buying more would save.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountPriceLevels = defineCatalogue('libAccountPriceLevels', {
  en: {
    level: '{name}, the seller’s price level: {percent}% off',
    levelSpend:
      '{name}, the seller’s price level for {spend} bought from them in {days} days: {percent}% off',
    tradeTier: 'Trade price, {percent}% off',
    b2bList: 'Your dealer price, {percent}% off',
    next: 'Buy {more} more for {name} ({percent}% off): save {saving}',
  },
  hi: {
    level: '{name}, विक्रेता का मूल्य स्तर: {percent}% छूट',
    levelSpend:
      '{name}, {days} दिनों में उनसे {spend} की खरीद पर विक्रेता का मूल्य स्तर: {percent}% छूट',
    tradeTier: 'ट्रेड कीमत, {percent}% छूट',
    b2bList: 'आपकी डीलर कीमत, {percent}% छूट',
    next: '{name} ({percent}% छूट) के लिए {more} और खरीदें: {saving} बचाएँ',
  },
  kn: {
    level: '{name}, ಮಾರಾಟಗಾರರ ಬೆಲೆ ಮಟ್ಟ: {percent}% ರಿಯಾಯಿತಿ',
    levelSpend:
      '{name}, {days} ದಿನಗಳಲ್ಲಿ ಅವರಿಂದ {spend} ಖರೀದಿಗೆ ಮಾರಾಟಗಾರರ ಬೆಲೆ ಮಟ್ಟ: {percent}% ರಿಯಾಯಿತಿ',
    tradeTier: 'ಟ್ರೇಡ್ ಬೆಲೆ, {percent}% ರಿಯಾಯಿತಿ',
    b2bList: 'ನಿಮ್ಮ ಡೀಲರ್ ಬೆಲೆ, {percent}% ರಿಯಾಯಿತಿ',
    next: '{name} ({percent}% ರಿಯಾಯಿತಿ) ಗಾಗಿ ಇನ್ನೂ {more} ಖರೀದಿಸಿ: {saving} ಉಳಿಸಿ',
  },
});
