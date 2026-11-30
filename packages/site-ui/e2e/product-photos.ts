// The demo catalogue's product photos (fixtures/products, drawn by its draw.py): a tile swatch, a
// bag of adhesive, a basin mixer or a stack of plywood, picked by a product's title, so a product
// the smoke run or a guide spec makes shows a picture instead of "No photo yet". No imports beyond
// Node's, so scripts/smoke*.ts can read it as well as the apps' Playwright suites.
import { readFileSync } from 'node:fs';

/** Words in a title, first match wins, and the photo they pick. */
const PHOTOS: readonly [RegExp, string][] = [
  [/adhesive|grout|cement|bag/i, 'adhesive'],
  [/mixer|tap|faucet|basin/i, 'mixer'],
  [/plywood|ply\b|board/i, 'plywood'],
  [/terrazzo/i, 'tile-terrazzo'],
  [/charcoal|black/i, 'tile-charcoal'],
  [/kota|stone/i, 'tile-kota'],
  [/athangudi|pattern/i, 'tile-athangudi'],
  [/oak|teak|wood|plank/i, 'tile-oak'],
  [/anti-skid|bathroom/i, 'tile-anti-skid'],
  [/parking|paver/i, 'tile-parking'],
  [/terracotta|rustic/i, 'tile-terracotta'],
  [/blue/i, 'tile-blue'],
  [/slate/i, 'tile-slate'],
  [/grey|gray/i, 'tile-grey'],
  [/marble|carrara|porcelain|slab/i, 'tile-marble'],
  [/wall|glazed|gloss/i, 'tile-wall'],
];

/** The photo's file name (without `.png`) for a product title; an ivory tile by default. */
export function productPhotoName(title: string): string {
  return PHOTOS.find(([words]) => words.test(title))?.[1] ?? 'tile-ivory';
}

/**
 * A product photo for a title (480 × 480 PNG, under 15 KB). Read when asked for, not on import:
 * unit tests load this module where the fixtures are not files.
 */
export function guideProductPhoto(title: string): Buffer<ArrayBuffer> {
  return readFileSync(
    new URL(`./fixtures/products/${productPhotoName(title)}.png`, import.meta.url),
  );
}
