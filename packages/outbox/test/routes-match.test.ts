// The local stack's event routes (scripts/event-routes.ts) and AWS's (Terraform's `routes` in
// infra/terraform/modules/platform/main.tf) are the same list (TP-01): a route missing in AWS
// drops that event family there without a sound, as projects', bookings' and the CRM's messages
// were dropped before. Here because this package reads `EVENT_ROUTES`; its turbo.json reruns the
// test when either file changes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  eventRoutesSetting,
  PRODUCER_ROUTES,
  type EventQueue,
  type Producer,
} from '../../../scripts/event-routes';
import { EventRoutes } from '../src/index';

const MAIN_TF = new URL('../../../infra/terraform/modules/platform/main.tf', import.meta.url);

/**
 * Local routes to queues AWS does not have yet. Each comes to Terraform with its queue and its
 * consumer, which are the owner's: `media-jobs` with the workers' media jobs
 * (docs/runbooks/on-call.md), `search-events` with the search service (R1-06).
 */
const NOT_IN_AWS_YET: readonly EventQueue[] = ['media-jobs', 'search-events'];

const PRODUCERS = Object.keys(PRODUCER_ROUTES) as Producer[];

/** `core-api = [ … ]` in the `routes` local: a producer and its entries. */
const PRODUCER_LIST = /"?([\w-]+)"?\s*=\s*\[([^\]]*)\]/g;
/** `{ prefix = "crm.", queue = "comms-events" }`: one route. */
const ROUTE = /\{\s*prefix\s*=\s*"([^"]*)"\s*,\s*queue\s*=\s*"([^"]*)"\s*,?\s*\}/g;

/** HCL without its `#` comments (no string in main.tf holds a ` #`). */
function withoutComments(hcl: string): string {
  return hcl
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)#.*$/, ''))
    .join('\n');
}

/** The text inside the braces that open at `open`. */
function braced(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, i);
  }
  throw new Error('main.tf: the `routes` braces never close');
}

/** Terraform's routes as sorted `prefix -> queue` lines per producer, and the queues it makes. */
function terraform(): { routes: Record<string, string[]>; queues: string[] } {
  const hcl = withoutComments(readFileSync(MAIN_TF, 'utf8'));
  const start = /^\s*routes\s*=\s*\{/m.exec(hcl);
  if (!start) throw new Error('main.tf: no `routes = {` local');
  const block = braced(hcl, start.index + start[0].length - 1);
  const routes: Record<string, string[]> = {};
  for (const [, producer = '', entries = ''] of block.matchAll(PRODUCER_LIST)) {
    const pairs = [...entries.matchAll(ROUTE)];
    // An entry in another shape would otherwise go unread, and its route unchecked.
    if (pairs.length !== (entries.match(/\{/g) ?? []).length)
      throw new Error(`main.tf: a route of ${producer} is not { prefix = "…", queue = "…" }`);
    routes[producer] = pairs.map(([, prefix, queue]) => `${prefix} -> ${queue}`).sort();
  }
  const queues = /module\s+"queues"\s*\{[^}]*?queues\s*=\s*\[([^\]]*)\]/.exec(hcl)?.[1];
  if (queues === undefined) throw new Error('main.tf: no `queues` in module "queues"');
  return { routes, queues: [...queues.matchAll(/"([^"]+)"/g)].map(([, name = '']) => name) };
}

/** A producer's local routes that AWS should have, as sorted `prefix -> queue` lines. */
function local(producer: Producer): string[] {
  return PRODUCER_ROUTES[producer]
    .filter(({ queue }) => !NOT_IN_AWS_YET.includes(queue))
    .map(({ prefix, queue }) => `${prefix} -> ${queue}`)
    .sort();
}

describe('event routes, locally and in AWS', () => {
  const aws = terraform();

  it('are given to the same producers', () => {
    expect(Object.keys(aws.routes).sort()).toEqual([...PRODUCERS].sort());
  });

  it.each(PRODUCERS)('are the same for %s', (producer) => {
    expect(
      aws.routes[producer],
      "main.tf's routes (received) against scripts/event-routes.ts (expected)",
    ).toEqual(local(producer));
  });

  it('wait only for queues AWS does not make yet', () => {
    for (const queue of NOT_IN_AWS_YET)
      expect(
        aws.queues,
        `Terraform makes ${queue} now: route its events there, and drop it from NOT_IN_AWS_YET`,
      ).not.toContain(queue);
  });

  it('name only queues Terraform makes', () => {
    const named = Object.values(aws.routes).flatMap((lines) =>
      lines.map((line) => line.split(' -> ')[1]),
    );
    expect(named.filter((queue) => !aws.queues.includes(queue ?? ''))).toEqual([]);
  });

  // supplier-fulfilment.md F9: Comms publishes `comms.delivery.failed.v1`, so only Comms' own
  // routes can carry it to core-api, where an order exception shows the buyer was not reached.
  it('carry a failed delivery from its producer, Comms, to core-api', () => {
    const reaches = (producer: Producer) =>
      PRODUCER_ROUTES[producer]
        .filter((route) => 'comms.delivery.failed.v1'.startsWith(route.prefix))
        .map((route) => route.queue);
    expect(reaches('comms')).toContain('core-api-events');
    // Another producer's list naming a Comms event would never match anything it publishes.
    for (const producer of PRODUCERS.filter((p) => p !== 'comms'))
      expect(PRODUCER_ROUTES[producer].filter((r) => r.prefix.startsWith('comms.'))).toEqual([]);
  });

  it.each(PRODUCERS)("give %s's EVENT_ROUTES setting in the shape the relay reads", (producer) => {
    const setting = EventRoutes.parse(
      JSON.parse(eventRoutesSetting(producer, 'http://localhost:9324/000000000000')),
    );
    expect(setting).toHaveLength(PRODUCER_ROUTES[producer].length);
    expect(setting[0]?.queueUrl).toMatch(/^http:\/\/localhost:9324\/000000000000\/[a-z-]+$/);
  });
});
