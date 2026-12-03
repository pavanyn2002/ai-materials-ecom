// The logo slots (FE-10, docs/design/company-kit.md §2.2): the images a company drops into
// `company-kit/logos/`, what each must be, and where `kit:apply` copies it. An empty slot keeps the
// image already in the tree (a warning; an error for production, where it would be the
// placeholder's). Images are checked by their headers only: no image library is needed.
import { forProduction, error, type CheckOptions, type Finding } from './findings';
import { LOGOS_DIR } from './layout';

type Size =
  | { kind: 'exact'; width: number; height: number }
  | { kind: 'square'; min: number }
  | { kind: 'wide'; minWidth: number };

export interface LogoSlot {
  file: string;
  format: 'png' | 'ico';
  size: Size | null;
  /** What it is, for the guide and the findings. */
  what: string;
  /** Where it goes, relative to the repository's root; a target in an app the tree lacks is skipped. */
  targets: readonly string[];
}

const BRAND_ASSETS = 'packages/brand-config/assets';
/** The apps that serve icons from their own `public/` folder. */
export const ICON_APPS = ['web', 'pro', 'seller', 'ops'] as const;
const inApps = (file: string) => ICON_APPS.map((app) => `apps/${app}/public/${file}`);

export const LOGO_SLOTS: readonly LogoSlot[] = [
  {
    file: 'logo.png',
    format: 'png',
    size: { kind: 'wide', minWidth: 480 },
    what: 'the logo with the name, wider than tall, at least 480 px wide',
    targets: [`${BRAND_ASSETS}/logo.png`],
  },
  {
    file: 'logo-mark.png',
    format: 'png',
    size: { kind: 'square', min: 512 },
    what: 'the mark alone, square, at least 512 px',
    targets: [`${BRAND_ASSETS}/logo-mark.png`],
  },
  {
    file: 'icon-512.png',
    format: 'png',
    size: { kind: 'exact', width: 512, height: 512 },
    what: 'the app icon, 512 × 512 px',
    targets: [`${BRAND_ASSETS}/icon-512.png`, ...inApps('icon-512.png')],
  },
  {
    file: 'icon-192.png',
    format: 'png',
    size: { kind: 'exact', width: 192, height: 192 },
    what: 'the app icon, 192 × 192 px',
    targets: inApps('icon-192.png'),
  },
  {
    file: 'apple-touch-icon.png',
    format: 'png',
    size: { kind: 'exact', width: 180, height: 180 },
    what: 'the icon phones keep on the home screen, 180 × 180 px',
    targets: ['apps/web/public/apple-touch-icon.png'],
  },
  {
    file: 'favicon.ico',
    format: 'ico',
    size: null,
    what: 'the browser tab icon, an .ico file (16 and 32 px inside)',
    targets: [`${BRAND_ASSETS}/favicon.ico`, ...inApps('favicon.ico')],
  },
];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG's width and height from its header; null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Whether the bytes are an icon file holding at least one image. */
export function isIco(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false;
  const count = bytes[4]! | (bytes[5]! << 8);
  return bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0 && count > 0;
}

function sizeProblem(size: Size, width: number, height: number): string | null {
  const got = `${width} × ${height} px`;
  switch (size.kind) {
    case 'exact':
      return width === size.width && height === size.height ? null : `is ${got}`;
    case 'square':
      return width === height && width >= size.min ? null : `is ${got}`;
    case 'wide':
      return width > height && width >= size.minWidth ? null : `is ${got}`;
  }
}

/** Why an image cannot fill its slot; null when it can. */
export function slotProblem(slot: LogoSlot, bytes: Uint8Array): string | null {
  if (slot.format === 'ico') return isIco(bytes) ? null : 'is not an .ico file';
  const size = pngSize(bytes);
  if (!size) return 'is not a PNG image';
  return slot.size ? sizeProblem(slot.size, size.width, size.height) : null;
}

/** The logos' findings: a bad image is an error, an empty slot keeps the image in the tree. */
export function checkLogos(
  logos: Readonly<Record<string, Uint8Array | null>>,
  options: CheckOptions,
): Finding[] {
  return LOGO_SLOTS.flatMap((slot): Finding[] => {
    const file = `${LOGOS_DIR}/${slot.file}`;
    const bytes = logos[slot.file] ?? null;
    if (!bytes) {
      return [forProduction(options, file, `empty: the image in the tree stays (${slot.what})`)];
    }
    const problem = slotProblem(slot, bytes);
    return problem ? [error(file, `${problem}; it must be ${slot.what}`)] : [];
  });
}
