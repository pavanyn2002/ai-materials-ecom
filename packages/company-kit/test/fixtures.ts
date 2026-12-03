// The shipped template as an in-memory kit, and images built from their headers alone.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrandConfig } from '@brand/config';
import type { KitFiles } from '../src/kit';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const TEMPLATE = resolve(ROOT, 'company-kit');

/** The template's text files by name (logo slots are empty as shipped). */
export function templateFiles(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(TEMPLATE)
      .filter((name) => /\.(json|env)$/.test(name))
      .map((name) => [name, readFileSync(resolve(TEMPLATE, name), 'utf8')]),
  );
}

export const templateJson = (name: string): Record<string, unknown> =>
  JSON.parse(templateFiles()[name]!) as Record<string, unknown>;

/** A kit folder in memory: text files by name, binary files by path under the kit. */
export function memoryKit(
  text: Record<string, string | null>,
  bytes: Record<string, Uint8Array> = {},
): KitFiles {
  return {
    text: (file) => text[file] ?? null,
    bytes: (file) => bytes[file] ?? null,
  };
}

/** The template with some files replaced (null removes one). */
export function templateWith(changes: Record<string, string | null>, bytes = {}): KitFiles {
  return memoryKit({ ...templateFiles(), ...changes }, bytes);
}

/** A PNG's signature and IHDR header: enough for the kit's size check. */
export function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** An icon file's header holding `count` images. */
export function ico(count = 2): Uint8Array {
  return new Uint8Array([0, 0, 1, 0, count, 0, 16, 16, 0, 0]);
}

/** Every slot filled with a fitting image. */
export function fullLogos(): Record<string, Uint8Array> {
  return {
    'logos/logo.png': png(960, 314),
    'logos/logo-mark.png': png(512, 512),
    'logos/icon-512.png': png(512, 512),
    'logos/icon-192.png': png(192, 192),
    'logos/apple-touch-icon.png': png(180, 180),
    'logos/favicon.ico': ico(),
  };
}

/** The template's brand with a change made to it, as brand.json's text. */
export const brandWith = (patch: (b: BrandConfig) => void): string => {
  const brand = templateJson('brand.json') as unknown as BrandConfig;
  patch(brand);
  return JSON.stringify(brand);
};
