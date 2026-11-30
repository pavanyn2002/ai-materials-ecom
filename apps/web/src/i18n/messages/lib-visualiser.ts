// The room visualiser in words (lib/visualiser): the AR preview, marking the customer's own floor,
// the surfaces and rooms it names, and the room described for people who cannot see it.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libVisualiser = defineCatalogue('libVisualiser', {
  en: {
    arOffer: 'See it on your floor in AR',
    arUnsupported:
      'AR needs a phone browser that supports WebXR, such as Chrome on Android. Your photo works on any device.',
    arFailed: 'AR could not start on this device. Your photo still shows the room.',
    arPlacing: 'Point your phone at the floor, then tap to place it.',
    mark_corners: 'Mark the floor’s four corners on the photo.',
    mark_shape:
      'Those corners do not make the floor’s outline; start again and mark its four corners.',
    mark_small: 'That is too small a part of the photo; mark the whole floor.',
    mark_size: 'Give the floor’s width and depth in millimetres, {min} to {max}.',
    floor: 'Floor',
    backWall: 'Back wall',
    yourRoom: 'Your room',
    yourRoomNumbered: 'Your room {n}',
    asPhotographed: '{surface}: as photographed',
    placed: '{surface}: {product}',
    placedAcross:
      '{surface}: {product}, {count} {material, select, tile {tiles} laminate {laminates} wallpaper {wallpapers} other {paints}} across',
  },
  hi: {
    arOffer: 'इसे AR में अपने फ़र्श पर देखें',
    arUnsupported:
      'AR के लिए ऐसा फ़ोन ब्राउज़र चाहिए जो WebXR सपोर्ट करे, जैसे Android पर Chrome। आपकी फ़ोटो किसी भी डिवाइस पर काम करती है।',
    arFailed: 'इस डिवाइस पर AR शुरू नहीं हो सका। आपकी फ़ोटो अब भी कमरा दिखाती है।',
    arPlacing: 'अपना फ़ोन फ़र्श की ओर करें, फिर रखने के लिए टैप करें।',
    mark_corners: 'फ़ोटो पर फ़र्श के चारों कोने चिह्नित करें।',
    mark_shape:
      'ये कोने फ़र्श की रूपरेखा नहीं बनाते; फिर से शुरू करें और इसके चारों कोने चिह्नित करें।',
    mark_small: 'यह फ़ोटो का बहुत छोटा हिस्सा है; पूरा फ़र्श चिह्नित करें।',
    mark_size: 'फ़र्श की चौड़ाई और गहराई मिलीमीटर में दें, {min} से {max} तक।',
    floor: 'फ़र्श',
    backWall: 'पीछे की दीवार',
    yourRoom: 'आपका कमरा',
    yourRoomNumbered: 'आपका कमरा {n}',
    asPhotographed: '{surface}: फ़ोटो जैसा',
    placed: '{surface}: {product}',
    placedAcross:
      '{surface}: {product}, आर-पार {count} {material, select, tile {टाइलें} laminate {लैमिनेट} wallpaper {वॉलपेपर} other {पेंट}}',
  },
  kn: {
    arOffer: 'ಇದನ್ನು AR ನಲ್ಲಿ ನಿಮ್ಮ ನೆಲದ ಮೇಲೆ ನೋಡಿ',
    arUnsupported:
      'AR ಗೆ WebXR ಬೆಂಬಲಿಸುವ ಫೋನ್ ಬ್ರೌಸರ್ ಬೇಕು, ಉದಾಹರಣೆಗೆ Android ನಲ್ಲಿ Chrome. ನಿಮ್ಮ ಫೋಟೋ ಯಾವುದೇ ಸಾಧನದಲ್ಲಿ ಕೆಲಸ ಮಾಡುತ್ತದೆ.',
    arFailed: 'ಈ ಸಾಧನದಲ್ಲಿ AR ಆರಂಭಿಸಲು ಆಗಲಿಲ್ಲ. ನಿಮ್ಮ ಫೋಟೋ ಇನ್ನೂ ಕೋಣೆಯನ್ನು ತೋರಿಸುತ್ತದೆ.',
    arPlacing: 'ನಿಮ್ಮ ಫೋನ್ ಅನ್ನು ನೆಲದ ಕಡೆಗೆ ತೋರಿಸಿ, ನಂತರ ಇರಿಸಲು ಟ್ಯಾಪ್ ಮಾಡಿ.',
    mark_corners: 'ಫೋಟೋದಲ್ಲಿ ನೆಲದ ನಾಲ್ಕು ಮೂಲೆಗಳನ್ನು ಗುರುತಿಸಿ.',
    mark_shape:
      'ಆ ಮೂಲೆಗಳು ನೆಲದ ಆಕಾರವನ್ನು ರೂಪಿಸುವುದಿಲ್ಲ; ಮತ್ತೆ ಆರಂಭಿಸಿ ಅದರ ನಾಲ್ಕು ಮೂಲೆಗಳನ್ನು ಗುರುತಿಸಿ.',
    mark_small: 'ಅದು ಫೋಟೋದ ತುಂಬಾ ಚಿಕ್ಕ ಭಾಗ; ಇಡೀ ನೆಲವನ್ನು ಗುರುತಿಸಿ.',
    mark_size: 'ನೆಲದ ಅಗಲ ಮತ್ತು ಆಳವನ್ನು ಮಿಲಿಮೀಟರ್‌ಗಳಲ್ಲಿ ನೀಡಿ, {min} ರಿಂದ {max} ವರೆಗೆ.',
    floor: 'ನೆಲ',
    backWall: 'ಹಿಂದಿನ ಗೋಡೆ',
    yourRoom: 'ನಿಮ್ಮ ಕೋಣೆ',
    yourRoomNumbered: 'ನಿಮ್ಮ ಕೋಣೆ {n}',
    asPhotographed: '{surface}: ಫೋಟೋದಲ್ಲಿರುವಂತೆ',
    placed: '{surface}: {product}',
    placedAcross:
      '{surface}: {product}, ಅಡ್ಡಲಾಗಿ {count} {material, select, tile {ಟೈಲ್‌ಗಳು} laminate {ಲ್ಯಾಮಿನೇಟ್‌ಗಳು} wallpaper {ವಾಲ್‌ಪೇಪರ್‌ಗಳು} other {ಬಣ್ಣಗಳು}}',
  },
});
