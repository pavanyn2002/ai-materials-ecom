// AR preview of a floor (docs/design/own-photo-visualiser.md §5, R7): WebXR `immersive-ar` with
// hit-testing, offered only where the browser says it supports it (Chrome on ARCore Android
// phones today); everywhere else the photo visualiser is the way. The pure parts: the feature
// check and the patch of floor laid at the product's real size. Unit-tested; the session itself is
// in components/storefront/ar-preview.tsx.
import { translator, type Locale } from '../../i18n/catalogue';
import { libVisualiser } from '../../i18n/messages/lib-visualiser';

/** The few WebXR shapes the preview uses (TypeScript's DOM library has none). */
export interface XrSystemLike {
  isSessionSupported(mode: string): Promise<boolean>;
  requestSession(mode: string, init?: Record<string, unknown>): Promise<unknown>;
}

/** The browser's WebXR, if it has one. */
export const xrOf = (nav: unknown): XrSystemLike | null => {
  const xr = (nav as { xr?: Partial<XrSystemLike> } | undefined)?.xr;
  return xr &&
    typeof xr.isSessionSupported === 'function' &&
    typeof xr.requestSession === 'function'
    ? (xr as XrSystemLike)
    : null;
};

/**
 * Whether this browser can show the floor in AR: WebXR with `immersive-ar`. Any failure (no
 * WebXR, a refusal, a browser that throws) reads as no, so the page simply shows the fallback.
 */
export async function arSupported(nav: unknown): Promise<boolean> {
  const xr = xrOf(nav);
  if (!xr) return false;
  try {
    return (await xr.isSessionSupported('immersive-ar')) === true;
  } catch {
    return false;
  }
}

/** The patch laid on the floor: two metres square, in front of the camera where the floor is hit. */
export const PATCH_MM = 2000;

export interface FloorPatch {
  /** x, y, z in metres, on the floor (y = 0), centred on the hit point. */
  positions: Float32Array;
  /** The texture's repeat at each corner: the patch's size over one repeat's real size (V5). */
  uvs: Float32Array;
  indices: Uint16Array;
  /** How many times the texture repeats across and down the patch. */
  repeat: { across: number; down: number };
}

/** A square of floor `sizeMm` across, its texture repeating at `textureMm`'s real size. */
export function floorPatch(
  sizeMm: number,
  textureMm: { widthMm: number; heightMm: number },
): FloorPatch {
  const half = sizeMm / 2000;
  const across = sizeMm / textureMm.widthMm;
  const down = sizeMm / textureMm.heightMm;
  return {
    positions: new Float32Array([-half, 0, -half, half, 0, -half, half, 0, half, -half, 0, half]),
    uvs: new Float32Array([0, 0, across, 0, across, down, 0, down]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    repeat: { across, down },
  };
}

/** What the page says about AR, by what the browser can do. */
export function arText(locale: Locale) {
  const t = translator(locale, libVisualiser);
  return {
    offer: t('arOffer'),
    unsupported: t('arUnsupported'),
    failed: t('arFailed'),
    placing: t('arPlacing'),
  };
}
