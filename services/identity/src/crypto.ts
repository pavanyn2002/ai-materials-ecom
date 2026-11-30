// Keyed hashes for lookups and AES-256-GCM for contact values at rest (identity.md §2).
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface IdentityCrypto {
  /** HMAC-SHA256: lets a unique index find a phone or email without storing it in clear. */
  lookupHash(value: string): string;
  encrypt(plaintext: string): string;
  decrypt(sealed: string): string;
  /** Digest of an OTP code, bound to its challenge so digests cannot be replayed across them. */
  otpDigest(challengeId: string, code: string): string;
  otpMatches(challengeId: string, code: string, digest: string): boolean;
}

export function createCrypto(keys: { hmacKey: string; dataKey: string }): IdentityCrypto {
  const hmacKey = Buffer.from(keys.hmacKey, 'base64');
  const dataKey = Buffer.from(keys.dataKey, 'base64');
  const hmac = (value: string) => createHmac('sha256', hmacKey).update(value).digest('hex');

  return {
    lookupHash: hmac,
    encrypt(plaintext) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', dataKey, iv, { authTagLength: TAG_BYTES });
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
    },
    decrypt(sealed) {
      const [version, payload] = sealed.split('.');
      if (version !== VERSION || !payload)
        throw new Error(`Unsupported ciphertext version "${version}"`);
      const raw = Buffer.from(payload, 'base64');
      // A pinned tag length: a shorter tag would be accepted otherwise, and is easy to forge.
      const decipher = createDecipheriv('aes-256-gcm', dataKey, raw.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([
        decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
    },
    otpDigest: (challengeId, code) => hmac(`otp:${challengeId}:${code}`),
    otpMatches(challengeId, code, digest) {
      const expected = Buffer.from(hmac(`otp:${challengeId}:${code}`), 'hex');
      const actual = Buffer.from(digest, 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
  };
}

/** 32 random bytes, base64url (43 characters). Session tokens are shown once and stored hashed. */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** Six digits from a CSPRNG. */
export const otpCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Plain SHA-256 is enough for high-entropy session tokens. */
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
