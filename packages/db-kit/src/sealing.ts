// Personal data at rest (compliance note §5.7): AES-256-GCM sealing, and a keyed hash so a unique
// index can find a value without storing it in clear. Same format as Identity's and Comms':
// `v1.` + base64(iv | tag | body).
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface Sealer {
  seal(plaintext: string): string;
  open(sealed: string): string;
}

export function createSealer(dataKey: string): Sealer {
  const key = Buffer.from(dataKey, 'base64');
  if (key.length !== 32) throw new Error('The data key must be 32 bytes, base64.');
  return {
    seal(plaintext) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
    },
    open(sealed) {
      const [version, payload] = sealed.split('.');
      if (version !== VERSION || !payload) throw new Error(`Unsupported ciphertext "${version}"`);
      const raw = Buffer.from(payload, 'base64');
      // A pinned tag length: a shorter tag would be accepted otherwise, and is easy to forge.
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([
        decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
    },
  };
}

/** HMAC-SHA256 of a normalised value, hex: equal inputs give equal hashes under one key. */
export function keyedHash(hmacKey: string, value: string): string {
  return createHmac('sha256', Buffer.from(hmacKey, 'base64')).update(value).digest('hex');
}
