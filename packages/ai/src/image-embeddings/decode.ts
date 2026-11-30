// Images in memory only (docs/design/visual-search.md V1, §6): the type told by the first bytes, a
// decompression bomb refused from its header, decoded by sharp straight from the buffer with its
// operation cache off, so no decoded image outlives the call that asked for it.
import sharp from 'sharp';
import type { Raster } from './features';
import { ImageUnreadable, type ImageType } from './types';

/** As Media's variants (media.md §6): 48-megapixel phone photos fit, a bomb does not. */
export const MAX_INPUT_PIXELS = 50_000_000;

// libvips would otherwise keep recent operations, decoded pixels included, for reuse.
sharp.cache(false);

/** A sharp pipeline over one image. */
type Pipeline = ReturnType<typeof sharp>;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** JPEG, PNG or WebP by the file's own signature; null for anything else. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= PNG.length && PNG.every((byte, i) => bytes[i] === byte)) return 'image/png';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Runs a decode, turning any failure of the image into `ImageUnreadable`. */
async function readable<T>(image: Uint8Array, work: (input: Pipeline) => Promise<T>) {
  if (!sniffImageType(image)) throw new ImageUnreadable('not a JPEG, PNG or WebP image');
  try {
    return await work(sharp(image, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS }));
  } catch (error) {
    throw new ImageUnreadable(`the image could not be read: ${(error as Error).message}`);
  }
}

/**
 * An image's width and height from its header alone, nothing decoded: a caller can refuse a photo
 * too large to decode before any pixel is read (visual-search.md V1).
 */
export function imageDimensions(image: Uint8Array): Promise<{ width: number; height: number }> {
  return readable(image, async (input) => {
    const { width, height } = await input.metadata();
    if (!width || !height) throw new Error('the image has no size');
    return { width, height };
  });
}

/** The image upright, on white, stretched to `size` square, as RGB pixels. */
export function rasterOf(image: Uint8Array, size: number): Promise<Raster> {
  return readable(image, async (input) => {
    const { data, info } = await input
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(size, size, { fit: 'fill' })
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    return {
      width: info.width,
      height: info.height,
      channels: info.channels,
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  });
}

/** The image upright, on white, at most `maxSide` pixels on its longer side, as a JPEG. */
export function jpegOf(image: Uint8Array, maxSide: number): Promise<Uint8Array> {
  return readable(image, async (input) => {
    const out = await input
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  });
}
