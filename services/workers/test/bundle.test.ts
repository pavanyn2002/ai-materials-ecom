// A person's data export (docs/design/data-rights.md §5, §8): workers zips the staged parts with a
// README, any standard reader opens it, and a repeated delivery records the same archive again.
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BUNDLE_README, handleMediaMessage, sha256Hex, type JobStore } from '../src/media';
import { crc32, zip } from '../src/zip';

const MEDIA_ID = 'med_01M4T000000000000000000ZIP';
const KEY = `private/data_export/2026/10/${MEDIA_ID}`;
const STAGING = 'private/data_export/staging/dsr_01M4T0000000000000000000RQ';

function memoryStore(): JobStore & { objects: Map<string, Uint8Array>; puts: string[] } {
  const objects = new Map<string, Uint8Array>();
  const puts: string[] = [];
  return {
    objects,
    puts,
    async get(key) {
      const body = objects.get(key);
      if (!body) throw new Error(`no object ${key}`);
      return body;
    },
    async put(key, body) {
      puts.push(key);
      objects.set(key, body);
    },
    exists: async (key) => objects.has(key),
  };
}

/** Reads a zip through its central directory, as a standard reader does. */
function unzip(archive: Uint8Array): Map<string, string> {
  const buf = Buffer.from(archive);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = inflateRawSync(buf.subarray(dataAt, dataAt + size));
    expect(crc32(data)).toBe(crc);
    files.set(name, data.toString('utf8'));
    at += 46 + nameLength;
  }
  return files;
}

const envelope = (data: Record<string, unknown>) => ({
  id: 'evt_01M4T0000000000000000000EV',
  type: 'media.bundle.requested.v1',
  occurredAt: '2026-10-24T06:00:00.000Z',
  producer: 'core-api',
  data,
});

describe('the zip writer', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes entries a reader inflates back, with UTF-8 names', () => {
    const archive = zip(
      [
        { name: 'a.json', data: new TextEncoder().encode('{"a":1}') },
        { name: 'नाम.txt', data: new TextEncoder().encode('x'.repeat(5000)) },
      ],
      new Date('2026-10-24T06:00:00.000Z'),
    );
    const files = unzip(archive);
    expect(files.get('a.json')).toBe('{"a":1}');
    expect(files.get('नाम.txt')).toBe('x'.repeat(5000));
  });
});

describe('data exports', () => {
  it('zips the README and every part once, and records its hash on every delivery', async () => {
    const store = memoryStore();
    const identity = JSON.stringify({ part: 'identity', records: { profile: [{ id: 'usr_1' }] } });
    const commerce = JSON.stringify({ part: 'core-api.commerce', records: {} });
    store.objects.set(`${STAGING}/identity.json`, new TextEncoder().encode(identity));
    store.objects.set(`${STAGING}/core-api.commerce.json`, new TextEncoder().encode(commerce));
    const calls: string[] = [];
    const deps = {
      store,
      recorder: {
        variantsReady: async () => undefined,
        documentRendered: async (id: string, sha: string) => void calls.push(`${id}:${sha}`),
      },
      htmlToPdf: async () => new Uint8Array(),
    };
    const message = envelope({
      mediaId: MEDIA_ID,
      storageKey: KEY,
      partKeys: {
        'identity.json': `${STAGING}/identity.json`,
        'core-api.commerce.json': `${STAGING}/core-api.commerce.json`,
      },
    });
    await handleMediaMessage(deps, message);
    await handleMediaMessage(deps, message);

    expect(store.puts).toEqual([KEY]);
    const archive = store.objects.get(KEY) as Uint8Array;
    const files = unzip(archive);
    expect([...files.keys()]).toEqual(['README.txt', 'core-api.commerce.json', 'identity.json']);
    expect(files.get('README.txt')).toBe(BUNDLE_README);
    expect(files.get('identity.json')).toBe(identity);
    expect(files.get('core-api.commerce.json')).toBe(commerce);
    const sha = sha256Hex(archive);
    expect(calls).toEqual([`${MEDIA_ID}:${sha}`, `${MEDIA_ID}:${sha}`]);
  });

  it('fails the delivery while a part is missing, so the queue retries it', async () => {
    const store = memoryStore();
    const deps = {
      store,
      recorder: { variantsReady: async () => undefined, documentRendered: async () => undefined },
      htmlToPdf: async () => new Uint8Array(),
    };
    await expect(
      handleMediaMessage(
        deps,
        envelope({
          mediaId: MEDIA_ID,
          storageKey: KEY,
          partKeys: { 'a.json': `${STAGING}/a.json` },
        }),
      ),
    ).rejects.toThrow(/no object/);
    expect(store.puts).toEqual([]);
  });

  it('refuses a part outside the staging area or with another name', async () => {
    const store = memoryStore();
    store.objects.set('private/generated_pdf/2026/10/med_x', new Uint8Array([1]));
    const deps = {
      store,
      recorder: { variantsReady: async () => undefined, documentRendered: async () => undefined },
      htmlToPdf: async () => new Uint8Array(),
    };
    for (const partKeys of [
      { 'a.json': 'private/generated_pdf/2026/10/med_x' },
      { '../a.json': `${STAGING}/a.json` },
      { 'a.json': `${STAGING}/../../generated_pdf/med_x` },
    ]) {
      await expect(
        handleMediaMessage(deps, envelope({ mediaId: MEDIA_ID, storageKey: KEY, partKeys })),
      ).rejects.toThrow(/refused/);
    }
    expect(store.puts).toEqual([]);
  });
});
