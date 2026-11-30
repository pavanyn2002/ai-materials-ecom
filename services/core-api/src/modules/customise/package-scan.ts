// What a configuration package must never hold (docs/design/adaptability.md A7, §10.1, R3-36): a
// secret (a field named like one, a key, token or password in a value, credentials in an address)
// or personal data (an email address, a mobile number, an Aadhaar number, a person's PAN). The
// scan reads every value of a body, and its field names unless the kind says its keys are data
// (a translation pack's message keys). It refuses rather than guesses: a refused package names the
// item and the path, so an admin can see what to take out. Pure.

export type FindingKind = 'secret' | 'personal data';

export interface Finding {
  kind: FindingKind;
  /** Where in the body: `a.b[2].c`; empty for the body itself. */
  path: string;
  /** What was found, in words; never the value itself. */
  what: string;
}

/** Field names that hold a secret (lower case, without `_` and `-`); `…Ref` names are not. */
export const SECRET_FIELD_NAMES: ReadonlySet<string> = new Set([
  'secret',
  'password',
  'passwd',
  'passphrase',
  'apikey',
  'apisecret',
  'accesskey',
  'secretkey',
  'privatekey',
  'signingkey',
  'signingsecret',
  'clientsecret',
  'webhooksecret',
  'token',
  'accesstoken',
  'refreshtoken',
  'authtoken',
  'bearertoken',
  'credentials',
  'authorization',
]);

/** Query parameters that carry a secret in an address. */
const SECRET_PARAMS: readonly string[] = [
  'token',
  'key',
  'apikey',
  'api_key',
  'access_key',
  'secret',
  'client_secret',
  'private_key',
  'sig',
  'signature',
  'password',
  'passwd',
  'pwd',
  'access_token',
  'refresh_token',
  'id_token',
  'jwt',
  'session',
  'sessionid',
  'auth',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  'x-goog-signature',
];

/** Secrets by their shape, wherever they appear in a text. */
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/, 'an AWS access key'],
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'a signed token'],
  [/(?<![A-Za-z0-9])rzp_(?:live|test)_[A-Za-z0-9]{10,}/, 'a payment gateway key'],
  [/(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/, 'an API key'],
  [/(?<![A-Za-z0-9])whsec_[A-Za-z0-9_-]{16,}/, 'a webhook signing secret'],
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{30,}/, 'an access token'],
  [/(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/, 'an access token'],
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/, 'an API key'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i, 'a bearer token'],
  [/\bBasic\s+(?=[A-Za-z0-9+/]*[0-9+/=])[A-Za-z0-9+/]{12,}={0,2}/, 'basic credentials'],
  // Any user part in an address (`user:pass@`, `:pass@`, a token as the user name).
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/?#@]+@/i, 'credentials in an address'],
  [new RegExp(`[?&#](?:${SECRET_PARAMS.join('|')})=[^&#\\s]{6,}`, 'i'), 'a secret in an address'],
];

/**
 * A key or token by its look: an unbroken run of at least 32 letters, digits and `_-+=` mixing
 * upper case, lower case and digits (a random key in base64), alone or within a longer text; a
 * whole text may also hold `/`. Hashes (lower-case hex) and ids (upper case and digits) do not
 * mix all three.
 */
const RANDOM_KEY = /^[A-Za-z0-9_\-+/=]{32,}$/;
const RANDOM_RUN = /[A-Za-z0-9_\-+=]{32,}/g;
const mixesAll = (text: string) => /[A-Z]/.test(text) && /[a-z]/.test(text) && /\d/.test(text);
const looksRandom = (text: string) =>
  (RANDOM_KEY.test(text) && mixesAll(text)) || (text.match(RANDOM_RUN) ?? []).some(mixesAll);

/** A whole text in base64 that decodes to printable text: read once more, decoded. */
const BASE64 = /^[A-Za-z0-9+/]{16,}={0,2}$/;
function decodedBase64(text: string): string | null {
  if (text.length % 4 !== 0 || !BASE64.test(text)) return null;
  const decoded = Buffer.from(text, 'base64').toString('latin1');
  return /^[\x20-\x7e\t\r\n]+$/.test(decoded) ? decoded : null;
}

/** Personal data by its shape (DPDP): never in a definition, a package or an event (A7). */
const PERSONAL_PATTERNS: readonly (readonly [RegExp, string])[] = [
  // Not an address's credentials (`https://user:pass@host`), which are a secret.
  [
    /(?<![:/A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/,
    'an email address',
  ],
  // `9876543210`, `+91 98765 43210`, `098765-43210`.
  [/(?<![A-Za-z0-9])(?:(?:\+91|0)[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/, 'a mobile number'],
  [/(?<![A-Za-z0-9])[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?![A-Za-z0-9])/, 'an Aadhaar number'],
  [/(?<![A-Za-z0-9])[A-Z]{3}P[A-Z]\d{4}[A-Z](?![A-Za-z0-9])/, 'a person’s PAN'],
];

/** A staff member's id (`usr_…`): one deployment's people, meaningless in another. */
const STAFF_ID = /(?<![A-Za-z0-9])usr_[0-9A-HJKMNP-TV-Z]{26}(?![A-Za-z0-9])/;

/**
 * What a field name holding a secret ends with, normalised: `apiToken`, `x-api-key`,
 * `encryption_key`, `smtpPassword`. A boolean under such a name (`requireToken`) holds none.
 */
const SECRET_NAME_ENDINGS: readonly string[] = [
  'secret',
  'password',
  'passwd',
  'passphrase',
  'apikey',
  'accesskey',
  'secretkey',
  'privatekey',
  'signingkey',
  'encryptionkey',
  'hmackey',
  'masterkey',
  'token',
  'credential',
  'credentials',
  'authorization',
];

const normalised = (name: string) => name.toLowerCase().replace(/[_-]/g, '');

/** A field name that holds a secret: `apiKey`, `client_secret`, `smtpPassword`; not `secretRef`. */
export const isSecretField = (name: string): boolean => {
  const n = normalised(name);
  return SECRET_FIELD_NAMES.has(n) || SECRET_NAME_ENDINGS.some((ending) => n.endsWith(ending));
};

/** What a text holds that may never travel, in words; a base64 text is read decoded too. */
export function textFindings(text: string, decode = true): { kind: FindingKind; what: string }[] {
  const found: { kind: FindingKind; what: string }[] = [];
  for (const [pattern, what] of SECRET_PATTERNS) {
    if (pattern.test(text)) found.push({ kind: 'secret', what });
  }
  if (looksRandom(text)) found.push({ kind: 'secret', what: 'what looks like a key or token' });
  for (const [pattern, what] of PERSONAL_PATTERNS) {
    if (pattern.test(text)) found.push({ kind: 'personal data', what });
  }
  const decoded = decode && found.length === 0 ? decodedBase64(text) : null;
  if (decoded) {
    for (const f of textFindings(decoded, false)) {
      found.push({ ...f, what: `${f.what}, in base64` });
    }
  }
  return found;
}

/**
 * A whole number read as personal data (a mobile or Aadhaar number written as a number). Round
 * numbers and limits (`9999999999`, `5000000000`) use few digits and are not read.
 */
function numberFindings(value: number): { kind: FindingKind; what: string }[] {
  if (!Number.isSafeInteger(value)) return [];
  const text = String(Math.abs(value));
  if (new Set(text).size < 4) return [];
  const found: { kind: FindingKind; what: string }[] = [];
  for (const [pattern, what] of PERSONAL_PATTERNS) {
    if (pattern.test(text)) found.push({ kind: 'personal data', what });
  }
  return found;
}

const join = (path: string, part: string | number) =>
  typeof part === 'number' ? `${path}[${part}]` : path ? `${path}.${part}` : part;

/** In a path, a field name that holds a secret or personal data itself. */
export const REDACTED_KEY = '[key]';

/** Findings at most, per body: enough to show what to take out. */
export const MAX_FINDINGS = 20;

/** Levels of a body read; anything deeper is refused rather than passed unread. */
export const MAX_SCAN_DEPTH = 64;

/**
 * Everything a body holds that may never travel: every string and whole number, and every field
 * name's text. A field named like a secret is one whatever it holds, unless it is empty or a
 * flag (null, a boolean, ''), and unless `keysAreData` (its names are data, not field names).
 */
export function scanBody(body: unknown, options: { keysAreData?: boolean } = {}): Finding[] {
  const findings: Finding[] = [];
  const visit = (value: unknown, path: string, depth: number) => {
    if (findings.length >= MAX_FINDINGS) return;
    if (typeof value === 'string') {
      for (const f of textFindings(value)) findings.push({ ...f, path });
      return;
    }
    if (typeof value === 'number') {
      for (const f of numberFindings(value)) findings.push({ ...f, path });
      return;
    }
    if (value === null || typeof value !== 'object') return;
    if (depth >= MAX_SCAN_DEPTH) {
      findings.push({ kind: 'secret', path, what: 'a value nested too deep to read' });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, join(path, i), depth + 1));
      return;
    }
    for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
      // A name that is itself a finding never appears in a path (paths are shown and audited).
      const named = textFindings(name);
      const shown = named.length > 0 ? REDACTED_KEY : name;
      const at = join(path, shown);
      const flag = v === null || typeof v === 'boolean' || v === '';
      if (!options.keysAreData && !flag && isSecretField(name)) {
        findings.push({ kind: 'secret', path: at, what: `a field named ${shown}` });
        continue;
      }
      for (const f of named) findings.push({ ...f, path: at });
      visit(v, at, depth + 1);
    }
  };
  visit(body, '', 0);
  return findings.slice(0, MAX_FINDINGS);
}

/** Whether a body names this deployment's staff by id (an approver, an assignee, a recipient). */
export function namesStaff(body: unknown): boolean {
  if (typeof body === 'string') return STAFF_ID.test(body);
  if (Array.isArray(body)) return body.some(namesStaff);
  if (body === null || typeof body !== 'object') return false;
  return Object.values(body as Record<string, unknown>).some(namesStaff);
}
