// The brand Comms sends under (docs/design/configuration.md §6, §10 S4; R2-75): the product's name in
// every template and the email sender come from core-api's register (`GET /internal/settings/
// values`), cached for 30 seconds. A send never waits on core-api: it takes the values last read,
// and the cache refreshes behind it; until a first read succeeds those are the shipped brand's, and
// a send tries again within seconds rather than waiting out the 30.
import { brand as shipped, brandWith, type BrandConfig } from '@brand/config';
import type { Clock } from '@platform/kernel';
import { headerText } from './encoded-words';

/** The keys Comms reads. */
export const COMMS_BRAND_KEYS = [
  'brand.names.product',
  'brand.email.from_name',
  'brand.email.from_address',
] as const;

/** §6: other services see a change within 30 seconds. */
export const BRAND_TTL_MS = 30_000;
/** Until a first read succeeds (core-api still starting), the next try comes this soon. */
export const BRAND_RETRY_MS = 1_500;

/** Reads values now; core-api's internal route in production. */
export type BrandSource = (
  keys: readonly string[],
) => Promise<readonly { key: string; value: unknown }[]>;

/** A text a deployment may change at runtime, or a fixed one (tests, the shipped brand). */
export type LiveText = string | (() => string);
export const textNow = (text: LiveText): string => (typeof text === 'function' ? text() : text);

/** The domain of an email address, lower case. */
export const domainOf = (address: string): string =>
  address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/**
 * The From header's value: a display name outside ASCII as RFC 2047 encoded words (as subjects
 * are), one with specials in quotes (RFC 5322); the registry already refuses `<>`. The words are
 * joined by spaces, since SES builds the header from this; the SMTP channel folds them.
 */
export function fromHeader(name: string, address: string): string {
  const clean = name.replace(/["\\\r\n]/g, '').trim();
  if (!/^[\x20-\x7e]*$/.test(clean)) {
    return `${headerText(clean, { lead: 'From: '.length, separator: ' ' })} <${address}>`;
  }
  return /[()<>@,;:".[\]]/.test(clean) ? `"${clean}" <${address}>` : `${clean} <${address}>`;
}

/** Waits for `work`, at most `ms`. */
async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

export function createBrandCache(deps: {
  source: BrandSource;
  clock: Clock;
  ttlMs?: number;
  retryMs?: number;
  /**
   * The domain Comms may send from (`MAIL_DOMAIN`, the SES identity's). A sender address outside
   * it would stop every email, so it is refused and the last good one kept. Unset: not checked.
   */
  mailDomain?: string | undefined;
  onError?: (error: unknown) => void;
  /** A sender address refused, told once per value. */
  onRefused?: (address: string, mailDomain: string) => void;
}) {
  const ttl = deps.ttlMs ?? BRAND_TTL_MS;
  const retry = deps.retryMs ?? BRAND_RETRY_MS;
  const mailDomain = deps.mailDomain?.toLowerCase();
  let current: BrandConfig = shipped;
  let loaded = false;
  let nextAt = Number.NEGATIVE_INFINITY;
  let pending: Promise<void> | null = null;
  let refused: string | null = null;

  /** The values read, with the last good sender kept in place of one outside the mail domain. */
  function checked(next: BrandConfig): BrandConfig {
    const address = next.email.fromAddress;
    if (!mailDomain || domainOf(address) === mailDomain) {
      refused = null;
      return next;
    }
    if (refused !== address) {
      refused = address;
      deps.onRefused?.(address, mailDomain);
    }
    return { ...next, email: { ...next.email, fromAddress: current.email.fromAddress } };
  }

  /** Reads the values again; a failure keeps the last ones (§7: "the last values it had"). */
  async function read(): Promise<void> {
    try {
      const values = await deps.source(COMMS_BRAND_KEYS);
      current = checked(
        brandWith(shipped, Object.fromEntries(values.map((v) => [v.key, v.value]))),
      );
      loaded = true;
      nextAt = deps.clock.now().getTime() + ttl;
    } catch (error) {
      deps.onError?.(error);
      // Try again after a while, not on every send: soon until a first read lands, then the TTL.
      nextAt = deps.clock.now().getTime() + (loaded ? ttl : retry);
    }
  }

  /** One read at a time: a read already under way is the one waited for. */
  function refresh(): Promise<void> {
    pending ??= read().finally(() => {
      pending = null;
    });
    return pending;
  }

  /** The brand to send under now; starts a refresh in the background once the values are old. */
  function now(): BrandConfig {
    if (!pending && deps.clock.now().getTime() >= nextAt) void refresh();
    return current;
  }

  return {
    refresh,
    /**
     * Boot: the first read, tried every `retryMs` and waited for at most `limitMs`, so the first
     * messages after a deploy go under the deployment's brand; past the limit (core-api still
     * starting) the shipped one, until a later read succeeds.
     */
    async ready(limitMs: number): Promise<void> {
      const deadline = Date.now() + limitMs;
      while (!loaded && Date.now() < deadline) {
        await within(refresh(), deadline - Date.now());
        if (loaded) return;
        const pause = Math.max(0, Math.min(retry, deadline - Date.now()));
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    },
    now,
    /** The product's name, for `{{brand.name}}`. */
    productName: () => now().names.product,
    /** The email sender: `Name <address>`. */
    from: () => fromHeader(now().email.fromName, now().email.fromAddress),
  };
}

export type BrandCache = ReturnType<typeof createBrandCache>;
