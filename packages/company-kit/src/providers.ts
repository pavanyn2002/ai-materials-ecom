// providers.env's checks (FE-10, docs/design/company-kit.md §4.3): the deployment's mode, edition
// and the provider each service starts with. The file names providers only: credentials go to the
// secret store by name (docs/guide/technical/integrations.md), never into the kit.
import { PLATFORM_EDITIONS, PLATFORM_MODES, type Edition } from '@platform/kernel';
import { error, forProduction, warning, type CheckOptions, type Finding } from './findings';
import { KIT_FILES } from './layout';

export interface ProviderVariable {
  service: 'comms' | 'core-api' | 'payments' | 'search' | 'workers';
  /** What it chooses, in the words the findings use. */
  what: string;
  /** The values the service accepts (its `config.ts`); a test holds them equal. */
  values: readonly string[];
  /** Values that stand in for a provider: refused for production. */
  standIns: readonly string[];
  /** The service starts without it: an empty value leaves the feature off. */
  optional: boolean;
}

const v = (
  service: ProviderVariable['service'],
  what: string,
  values: readonly string[],
  standIns: readonly string[],
  optional = false,
): ProviderVariable => ({ service, what, values, standIns, optional });

/** Every `*_PROVIDER` variable of every service, as its `config.ts` declares it. */
export const PROVIDER_VARIABLES: Readonly<Record<string, ProviderVariable>> = {
  EMAIL_PROVIDER: v('comms', 'e-mail', ['log', 'smtp', 'ses'], ['log']),
  SMS_PROVIDER: v('comms', 'text messages', ['log', 'mock'], ['log', 'mock']),
  WHATSAPP_PROVIDER: v('comms', 'WhatsApp', ['log', 'mock'], ['log', 'mock']),
  PUSH_PROVIDER: v('comms', 'browser notifications', ['none', 'webpush'], []),
  PAYMENTS_PROVIDER: v('payments', 'the payment aggregator', ['mock', 'razorpay'], ['mock']),
  ESCROW_BANK_PROVIDER: v('payments', 'the escrow bank', ['none', 'mock'], ['mock']),
  WAGE_PAYOUT_PROVIDER: v('payments', 'wage payouts', ['none', 'mock'], ['mock']),
  EINVOICE_PROVIDER: v('payments', 'e-invoicing', ['none', 'mock', 'gsp'], ['mock']),
  VERIFICATION_PROVIDER: v('core-api', 'identity checks (KYC)', ['mock'], ['mock']),
  GST_PROVIDER: v('core-api', 'GSTIN lookups', ['mock'], ['mock']),
  LEAD_ADS_PROVIDER: v('core-api', 'lead ads', ['mock'], ['mock'], true),
  CALL_PROVIDER: v('core-api', 'calls', ['mock'], ['mock'], true),
  VIDEO_PROVIDER: v('core-api', 'video visits', ['mock', 'google'], ['mock']),
  ESIGN_PROVIDER: v('core-api', 'e-signing', ['mock'], ['mock'], true),
  LENDING_PROVIDER: v('core-api', 'lending', ['mock'], ['mock'], true),
  LOGISTICS_PROVIDER: v('core-api', 'shipping', ['mock'], ['mock'], true),
  AI_PROVIDER: v('core-api', 'AI', ['mock', 'anthropic', 'bedrock', 'off'], ['mock']),
  TRANSCRIPTION_PROVIDER: v('core-api', 'transcription', ['mock', 'off'], ['mock'], true),
  IMAGE_EMBEDDINGS_PROVIDER: v('search', 'image search', ['off', 'mock', 'bedrock'], ['mock']),
  SEGMENTATION_PROVIDER: v('workers', 'room photo segmentation', ['off', 'mock'], ['mock']),
};

/** What else the file may name: the deployment's shape, not a provider. */
const SHAPE_VARIABLES: readonly string[] = ['PLATFORM_MODE', 'PLATFORM_EDITION'];

const FILE = KIT_FILES.providers;
const LINE = /^([A-Z][A-Z0-9_]*)=(.*)$/;
const QUOTED = /^(['"])(.*)\1$/;

export interface EnvFile {
  values: Readonly<Record<string, string>>;
  findings: Finding[];
}

/** `KEY=value` lines; `#` comments and blank lines are skipped; quotes around a value are dropped. */
export function parseEnvFile(text: string): EnvFile {
  const values: Record<string, string> = {};
  const findings: Finding[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const match = LINE.exec(line);
    if (!match) {
      findings.push(error(FILE, `line ${index + 1}: not KEY=value`));
      return;
    }
    const key = match[1] ?? '';
    if (Object.hasOwn(values, key)) findings.push(error(FILE, `${key}: named twice`));
    values[key] = (match[2] ?? '').trim().replace(QUOTED, '$2');
  });
  return { values, findings };
}

function oneOf(key: string, value: string, allowed: readonly string[]): Finding[] {
  return allowed.includes(value) ? [] : [error(FILE, `${key}: one of ${allowed.join(', ')}`)];
}

function providerFinding(
  key: string,
  variable: ProviderVariable,
  value: string | undefined,
  options: CheckOptions,
): Finding[] {
  if (value === undefined) {
    return [error(FILE, `${key}: not named; choose the provider for ${variable.what}`)];
  }
  if (value === '' && variable.optional) return [];
  if (!variable.values.includes(value)) {
    const shown = value === '' ? '(empty)' : value;
    return [error(FILE, `${key}: ${shown} is not one of ${variable.values.join(', ')}`)];
  }
  if (!variable.standIns.includes(value)) return [];
  const real = variable.values.filter((x) => !variable.standIns.includes(x));
  const next =
    real.length > 0
      ? `choose ${real.join(' or ')}`
      : 'this release ships no real one: add an adapter (packages/company-kit/adapter-starter)';
  return [forProduction(options, FILE, `${key}: ${value} stands in for ${variable.what}; ${next}`)];
}

function unknownFinding(key: string): Finding {
  return key.endsWith('_PROVIDER')
    ? error(FILE, `${key}: no service reads it`)
    : warning(FILE, `${key}: the kit names providers only; other settings go to the deployment`);
}

/** What stops the providers file describing a deployment, and the stand-ins it names. */
export function checkProviders(text: string, options: CheckOptions): EnvFile {
  const parsed = parseEnvFile(text);
  const { values } = parsed;
  const unknown = Object.keys(values)
    .filter((k) => !Object.hasOwn(PROVIDER_VARIABLES, k) && !SHAPE_VARIABLES.includes(k))
    .map(unknownFinding);
  const providers = Object.entries(PROVIDER_VARIABLES).flatMap(([key, variable]) =>
    providerFinding(key, variable, values[key], options),
  );
  return {
    values,
    findings: [
      ...parsed.findings,
      ...oneOf('PLATFORM_MODE', values.PLATFORM_MODE ?? '', PLATFORM_MODES),
      ...oneOf('PLATFORM_EDITION', values.PLATFORM_EDITION ?? '', PLATFORM_EDITIONS),
      ...unknown,
      ...providers,
    ],
  };
}

/** The edition the file names, or null when it names none that exists. */
export function editionOf(values: Readonly<Record<string, string>>): Edition | null {
  const named = values.PLATFORM_EDITION ?? '';
  return (PLATFORM_EDITIONS as readonly string[]).includes(named) ? (named as Edition) : null;
}
