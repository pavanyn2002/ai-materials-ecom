import { createECDH, randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { brand } from '@brand/config';
import { fileURLToPath } from 'node:url';
import type { AuthzOptions, Principal } from '@platform/authz';
import { createCommsClient } from '@platform/contracts/clients/comms';
import {
  createServiceDb,
  migrateService,
  provisionService,
  type ServiceDb,
} from '@platform/db-kit';
import { createLogger, type Logger } from '@platform/kernel/logger';
import {
  fakeClock,
  injectFetch,
  startPostgres,
  type FakeClock,
  type TestPostgres,
} from '@platform/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { buildApp, type CommsDeps } from '../src/app';
import { createBreaker, memoryChannel, type MemoryChannel } from '../src/channels';
import { createDispatcher, type Dispatcher } from '../src/dispatch';
import { createNotifier, type Notifier } from '../src/notify';
import { listRecipients, type Recipient, type RecipientResolver } from '../src/recipients';
import type { SnsOptions } from '../src/routes-webhooks';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const START = new Date('2026-10-13T06:00:00.000Z');

export const USER_ID = 'usr_01M4T000000000000000000USR';
export const USER_2_ID = 'usr_01M4T00000000000000000USR2';
/** The apps' domains, for deep links and the in-app centre's links. */
export const DOMAINS = {
  web: 'https://brand.example',
  pro: 'https://pro.brand.example',
  seller: 'https://seller.brand.example',
  ops: 'https://ops.brand.example',
};
/** The one SNS topic the SES webhook accepts in tests. */
export const SES_TOPIC = 'arn:aws:sns:ap-south-1:123456789012:ses-events';

export const PRINCIPALS: Record<string, Principal> = {
  'svc-identity': { kind: 'service', clientId: 'svc_identity', permissions: ['comms:send:direct'] },
  'svc-core-api': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: [
      'comms:conversations:read',
      'comms:threads:write',
      // Tests of Comms' provider instances for the console (adaptability.md §8, R3-33).
      'providers:internal:test',
    ],
  },
  'user-1': {
    kind: 'user',
    userId: USER_ID,
    sessionId: 'ses_1',
    memberships: [],
    permissions: [],
  },
  'user-2': {
    kind: 'user',
    userId: USER_2_ID,
    sessionId: 'ses_4',
    memberships: [],
    permissions: [],
  },
  'staff-support': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000SUPPRT',
    sessionId: 'ses_2',
    roles: ['support'],
    permissions: ['comms:read', 'comms:inbox:read', 'comms:inbox:reply'],
  },
  'staff-admin': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000000ADMN1',
    sessionId: 'ses_3',
    roles: ['admin'],
    permissions: ['comms:read', 'comms:templates:submit', 'comms:inbox:read', 'comms:inbox:reply'],
  },
};

/** A browser's push keys as one sends them: a fresh P-256 public key and auth secret, base64url. */
export function browserKeys(): { p256dh: string; auth: string } {
  const ecdh = createECDH('prime256v1');
  return {
    p256dh: ecdh.generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

export const testAuth: AuthzOptions = { authenticate: async (token) => PRINCIPALS[token] ?? null };

export interface Harness {
  app: Awaited<ReturnType<typeof buildApp>>;
  service: ServiceDb;
  clock: FakeClock;
  channels: { email: MemoryChannel; sms: MemoryChannel; whatsapp: MemoryChannel };
  deps: CommsDeps;
  /** Users and organisations the fake Identity knows: ref -> recipients. */
  people: Map<string, Recipient[]>;
  resolver: RecipientResolver;
  notifier: Notifier;
  dispatcher: Dispatcher;
  /** Structured log lines (metrics and alarms) written by the dispatcher. */
  logs: Record<string, unknown>[];
  sns: { certs: Map<string, string>; confirmed: string[] };
  client(token?: string): ReturnType<typeof createCommsClient>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  const postgres: TestPostgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'comms', password: 'pw' });
  await admin.end();
  const service = createServiceDb({
    connectionString: postgres.urlFor('comms_rw', 'pw'),
    schema: 'comms',
  });
  await migrateService(service.db, { schema: 'comms', migrationsFolder: MIGRATIONS });

  const clock = fakeClock(START);
  const channels = {
    email: memoryChannel('email'),
    sms: memoryChannel('sms'),
    whatsapp: memoryChannel('whatsapp'),
  };
  const people = new Map<string, Recipient[]>();
  const lists = { finance: ['finance-1@brand.test', 'finance-2@brand.test'] };
  const resolver: RecipientResolver = {
    async resolve(refs) {
      return refs.flatMap((ref) =>
        ref.startsWith('list:') ? listRecipients(lists, ref) : (people.get(ref) ?? []),
      );
    },
  };
  const logs: Record<string, unknown>[] = [];
  const logger: Logger = createLogger({
    service: 'comms',
    level: 'info',
    destination: new Writable({
      write(chunk, _encoding, done) {
        logs.push(JSON.parse(String(chunk)));
        done();
      },
    }),
  });
  const snsState = { certs: new Map<string, string>(), confirmed: [] as string[] };
  const sns: SnsOptions = {
    fetchCert: async (url) => {
      const cert = snsState.certs.get(url);
      if (!cert) throw new Error('unknown certificate');
      return cert;
    },
    confirm: async (url) => {
      snsState.confirmed.push(url);
    },
    topicArn: SES_TOPIC,
  };
  const deps: CommsDeps = {
    db: service.db,
    clock,
    auth: testAuth,
    hmacKey: Buffer.alloc(32, 3).toString('base64'),
    channels,
    breaker: createBreaker({ clock }),
    sns,
    // push.test.ts registers many devices an hour as one person on one app; its limit test builds
    // an app without this to check the real limit (PWA-1).
    pushDeviceChangesPerHour: 1_000,
    domains: DOMAINS,
    // Combined, as before editions (E4), whatever the tree's default: edition tests name theirs.
    edition: 'combined',
    logger: process.env.TEST_LOGS ? createLogger({ service: 'comms', level: 'error' }) : false,
  };
  const app = await buildApp(deps);
  const notifier = createNotifier({
    clock,
    brandName: brand.names.product,
    resolver,
    channels: ['email', 'sms', 'whatsapp'],
    domains: DOMAINS,
  });
  const dispatcher = createDispatcher({
    db: service.db,
    clock,
    hmacKey: deps.hmacKey,
    brandName: brand.names.product,
    channels,
    breaker: deps.breaker as NonNullable<CommsDeps['breaker']>,
    resolver,
    logger,
  });
  return {
    app,
    service,
    clock,
    channels,
    deps,
    people,
    resolver,
    notifier,
    dispatcher,
    logs,
    sns: snsState,
    client: (token) =>
      createCommsClient({
        baseUrl: 'http://comms.test',
        fetch: injectFetch(app),
        getToken: () => token,
      }),
    async reset() {
      clock.set(START);
      for (const channel of Object.values(channels)) channel.reset();
      deps.breaker?.reset();
      people.clear();
      logs.length = 0;
      snsState.certs.clear();
      snsState.confirmed.length = 0;
      await service.db.execute(
        sql`truncate conversation_messages, conversations, provider_templates, channel_deliveries, notifications, preferences, marketing_consents, consent_records, suppressions, template_versions_rm,
            audit_log, outbox_events, consumed_events cascade`,
      );
    },
    async close() {
      await app.close();
      await service.close();
      await postgres.stop();
    },
  };
}
