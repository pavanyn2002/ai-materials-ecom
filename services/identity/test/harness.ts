import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import {
  createServiceDb,
  migrateService,
  provisionService,
  type ServiceDb,
} from '@platform/db-kit';
import {
  fakeClock,
  injectFetch,
  startPostgres,
  type FakeClock,
  type TestPostgres,
} from '@platform/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { buildApp, type IdentityDeps } from '../src/app';
import type { OtpPolicy } from '../src/auth/otp';
import { createServiceTokenSigner } from '../src/auth/service-tokens';
import { createSessionService } from '../src/auth/sessions';
import { createCrypto } from '../src/crypto';
import { memoryMessenger, type MemoryMessenger } from '../src/messenger';
import { createLogger } from '@platform/kernel/logger';
import { IDP_CLIENT, IDP_ISSUER, startFakeIdp } from './fake-idp';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const START = new Date('2026-10-13T06:00:00.000Z');

export const OPS_URL = 'https://ops.test';

export const TEST_KEYS = {
  hmacKey: Buffer.alloc(32, 7).toString('base64'),
  dataKey: Buffer.alloc(32, 9).toString('base64'),
};

export function testSigningKey(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

export interface Harness {
  app: Awaited<ReturnType<typeof buildApp>>;
  service: ServiceDb;
  sender: MemoryMessenger;
  clock: FakeClock;
  deps: IdentityDeps;
  idp: Awaited<ReturnType<typeof startFakeIdp>>;
  client(token?: string): ReturnType<typeof createIdentityClient>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function startHarness(
  options: {
    otpPolicy?: Partial<OtpPolicy>;
    staffSso?: boolean;
    testHooks?: Pick<IdentityDeps, 'otpTestContacts' | 'staffTestSignIn'>;
    /** Network's seats per organisation (pro-subscription.md P8); the team cap alone without. */
    seats?: IdentityDeps['seats'];
  } = {},
): Promise<Harness> {
  const postgres: TestPostgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'identity', password: 'pw' });
  await admin.end();

  const service = createServiceDb({
    connectionString: postgres.urlFor('identity_rw', 'pw'),
    schema: 'identity',
  });
  await migrateService(service.db, { schema: 'identity', migrationsFolder: MIGRATIONS });

  const idp = await startFakeIdp();
  const sender = memoryMessenger();
  const clock = fakeClock(START);
  const deps: IdentityDeps = {
    db: service.db,
    crypto: createCrypto(TEST_KEYS),
    clock,
    messenger: sender,
    otpPolicy: { perIp: { max: 1_000, windowMs: 3_600_000 }, ...options.otpPolicy },
    sessions: createSessionService({ db: service.db, clock }),
    signer: await createServiceTokenSigner(testSigningKey(), clock),
    // Combined, as before editions (E4), whatever the tree's default: edition tests name theirs.
    edition: 'combined',
    ...options.testHooks,
    ...(options.seats ? { seats: options.seats } : {}),
    // TEST_LOGS=1 shows service logs while debugging a failing test.
    logger: process.env.TEST_LOGS ? createLogger({ service: 'identity', level: 'error' }) : false,
    ...(options.staffSso
      ? {
          staffSso: {
            issuer: IDP_ISSUER,
            clientId: IDP_CLIENT.clientId,
            clientSecret: IDP_CLIENT.clientSecret,
            redirectUri: 'http://identity.test/v1/auth/staff/callback',
            allowedReturnUrls: [`${OPS_URL}/auth/callback`],
            emailDomains: ['example.in'],
            requireMfa: true,
            fetch: (url: string, init: RequestInit) => idp.fetch(url, init),
          },
        }
      : {}),
  };
  const app = await buildApp(deps);

  return {
    app,
    service,
    sender,
    clock,
    deps,
    idp,
    client: (token) =>
      createIdentityClient({
        baseUrl: 'http://identity.test',
        fetch: injectFetch(app),
        getToken: () => token,
      }),
    async reset() {
      sender.sent.length = 0;
      sender.invites.length = 0;
      clock.set(START);
      await service.db.execute(
        sql`truncate api_keys, staff_handoffs, staff_logins, staff_city_widenings, staff_cities, staff_roles, staff, addresses, service_clients,
            audit_log, outbox_events, consumed_events, consents, sessions, otp_challenges,
            memberships, organisations, identities, users cascade`,
      );
    },
    async close() {
      await app.close();
      await service.close();
      await postgres.stop();
    },
  };
}
