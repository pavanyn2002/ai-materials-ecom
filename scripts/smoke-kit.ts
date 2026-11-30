// Helpers shared by the local and staging smoke suites (scripts/smoke.ts, smoke-staging.ts).
import { parseEdition, productOn, type Edition } from '../packages/kernel/src/edition';
export const started = Date.now();

export const step = (message: string) =>
  process.stdout.write(`  ✓ ${message} (${((Date.now() - started) / 1000).toFixed(1)}s)\n`);

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until the probe returns a value, or fails after `ms`. */
export async function eventually<T>(
  what: string,
  probe: () => Promise<T | undefined>,
  ms = 20_000,
  intervalMs = 500,
): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== undefined) return value;
    await sleep(intervalMs);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * The edition the local smoke run drives (docs/design/editions.md §7): `PLATFORM_EDITION`, else
 * `EDITION` (as `scripts/gate.sh` passes it), else the one `pnpm db:reset` gave the stack's
 * core-api, else Combined. Shared steps run in every edition, each product's steps with that
 * product, and the steps across both only in Combined.
 */
export function smokeEdition(stackEdition: string | undefined): {
  edition: Edition;
  materials: boolean;
  projects: boolean;
  combined: boolean;
} {
  const edition = parseEdition(process.env.PLATFORM_EDITION || process.env.EDITION || stackEdition);
  return {
    edition,
    materials: productOn(edition, 'materials'),
    projects: productOn(edition, 'projects'),
    combined: edition === 'combined',
  };
}

/** Says a step was left out because the edition leaves out what it needs. */
export const skipped = (what: string, edition: Edition) =>
  process.stdout.write(`  - ${what} skipped: not part of the ${edition} edition\n`);
