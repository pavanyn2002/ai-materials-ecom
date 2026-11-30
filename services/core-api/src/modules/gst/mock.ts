// The deterministic GST services mock (docs/design/gst-services.md §5): stateless, so results
// survive a restart. The GSTIN's PAN digits decide its status (`0000` not found, `9999` cancelled,
// `8888` suspended, else active), as the verification mock reads them; names and addresses come
// from the GSTIN; an e-way bill's number comes from its key, so asking again returns the same
// bill. Set `down` to fail; `bills` counts the bills made, by key.
import { createHash } from 'node:crypto';
import { GstServicesUnavailableError, type GstServices } from './provider';

const DAY_MS = 86_400_000;

/** Twelve digits from a key, never starting with 0 (the portal's numbers do not). */
function digits(key: string): string {
  const hex = createHash('sha256').update(key).digest('hex');
  const n = BigInt(`0x${hex.slice(0, 15)}`) % 900_000_000_000n;
  return String(n + 100_000_000_000n);
}

export function mockGstServices(
  clock: { now(): Date } = { now: () => new Date() },
): GstServices & { down: boolean; bills: Map<string, string>; calls: number } {
  const bills = new Map<string, string>();
  const mock = {
    name: 'mock',
    down: false,
    bills,
    /** How many e-way bills were asked for, repeats included. */
    calls: 0,
    async lookupGstin(gstin: string) {
      if (mock.down) throw new GstServicesUnavailableError();
      const pan = gstin.slice(2, 12);
      const panDigits = pan.slice(5, 9);
      if (panDigits === '0000') {
        return {
          status: 'not_found' as const,
          legalName: null,
          tradeName: null,
          address: null,
          stateCode: null,
        };
      }
      const status =
        panDigits === '9999'
          ? ('cancelled' as const)
          : panDigits === '8888'
            ? ('suspended' as const)
            : ('active' as const);
      return {
        status,
        legalName: `${pan.slice(0, 5)} Enterprises Private Limited`,
        tradeName: `${pan.slice(0, 5)} Traders`,
        address: {
          line1: `${panDigits} Industrial Area`,
          line2: null,
          city: 'Bengaluru',
          state: 'KA',
          pincode: '560058',
        },
        stateCode: gstin.slice(0, 2),
      };
    },
    async generateEwayBill(input: { key: string }) {
      if (mock.down) throw new GstServicesUnavailableError();
      mock.calls += 1;
      const number = digits(input.key);
      bills.set(input.key, number);
      return { number, validUntil: new Date(clock.now().getTime() + DAY_MS) };
    },
  };
  return mock;
}
