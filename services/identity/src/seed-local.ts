// `pnpm seed:local` (run by `pnpm db:reset`, R0-14): staff who sign in through the local mock
// IdP, a demo customer, the edition's demo businesses (demo-orgs.ts: a vendor with Projects, a
// seller with Materials) and service clients for every local service.
// Prints the client credentials as JSON for the caller to put in the local env. Local only.
import { createServiceDb } from '@platform/db-kit';
import { newId, systemClock } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { SERVICE_NAME } from './app';
import { NOTICE_VERSION } from './auth/otp';
import { createSessionService } from './auth/sessions';
import { createServiceClientRecord, PLATFORM_CLIENTS, SMOKE_CLIENT } from './auth/service-clients';
import { loadConfig, staffSsoConfig } from './config';
import { normaliseContact } from './contact';
import { createCrypto } from './crypto';
import { demoOrgsFor, type DemoOrg } from './demo-orgs';
import { consents, identities, memberships, users } from './db/schema';
import { memoryMessenger } from './messenger';
import { createOrgService } from './orgs/service';
import type { StaffRole } from './roles';
import { provisionStaff } from './staff/service';

const config = loadConfig();
if (
  config.NODE_ENV === 'production' ||
  !/@(localhost|127\.0\.0\.1)[:/]/.test(config.DATABASE_URL)
) {
  process.stderr.write('seed:local refuses to run outside a local database.\n');
  process.exit(2);
}

const LOCAL_CLIENTS: Record<string, readonly string[]> = {
  ...PLATFORM_CLIENTS,
  smoke: SMOKE_CLIENT,
};

const STAFF: { email: string; displayName: string; roles: StaffRole[] }[] = [
  { email: 'admin@brand.example', displayName: 'Asha Admin', roles: ['admin'] },
  // A second admin in every city: two always remain who can widen anyone (H2), so the e2e specs
  // that make Omar an admin for a two-person decision can take it back, and can limit his cities.
  { email: 'admin2@brand.example', displayName: 'Anil Admin', roles: ['admin'] },
  { email: 'finance@brand.example', displayName: 'Farhan Finance', roles: ['finance'] },
  { email: 'support@brand.example', displayName: 'Sana Support', roles: ['support'] },
  // The smoke run's second Ops member, signed in by the staff test hook: two people per decision.
  { email: 'ops2@brand.example', displayName: 'Omar Ops', roles: ['ops'] },
];

const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
const db = service.db;
const clock = systemClock;
const crypto = createCrypto({
  hmacKey: config.IDENTITY_HMAC_KEY,
  dataKey: config.IDENTITY_DATA_KEY,
});
try {
  const domains = staffSsoConfig(config)?.emailDomains;
  for (const person of STAFF) {
    await provisionStaff(db, crypto, person, clock, domains ? { emailDomains: domains } : {});
  }

  /** A demo user with a verified phone and email and the sign-up consents, made once. */
  const seeded = async (person: { phone: string; email: string; name: string }) => {
    const contacts = (['phone', 'email'] as const).map((kind) => {
      const value = normaliseContact(kind, person[kind]) as string;
      return { kind, value, hash: crypto.lookupHash(`${kind}:${value}`) };
    });
    const [found] = await db
      .select({ userId: identities.userId })
      .from(identities)
      .where(eq(identities.valueHash, contacts[0]!.hash));
    if (found) return found.userId;
    const now = clock.now();
    const userId = newId('usr');
    await db.transaction(async (tx) => {
      await tx
        .insert(users)
        .values({ id: userId, displayName: person.name, createdAt: now, updatedAt: now });
      await tx.insert(identities).values(
        contacts.map((contact, index) => ({
          id: newId('idn'),
          userId,
          kind: contact.kind,
          valueEnc: crypto.encrypt(contact.value),
          valueHash: contact.hash,
          verifiedAt: now,
          isPrimary: index === 0,
          createdAt: now,
        })),
      );
      await tx.insert(consents).values(
        (['account', 'transactional'] as const).map((purpose) => ({
          id: newId('cns'),
          userId,
          purpose,
          noticeVersion: NOTICE_VERSION,
          givenAt: now,
          channel: 'local_seed',
          // Demo people are adults, as sign-up asks (dpdp-loose-ends.md A1).
          adultDeclaredAt: purpose === 'account' ? now : null,
        })),
      );
    });
    return userId;
  };
  const customerId = await seeded({
    phone: '+919900000001',
    email: 'customer@example.com',
    name: 'Demo Customer',
  });
  const orgs = createOrgService({
    db,
    crypto,
    clock,
    messenger: memoryMessenger(),
    sessions: createSessionService({ db, clock }),
    edition: config.PLATFORM_EDITION,
  });
  /** The demo business and its owner, made once: only the kinds this edition has (E-D9). */
  const made: Partial<Record<DemoOrg['kind'], { userId: string; orgId: string }>> = {};
  for (const demo of demoOrgsFor(config.PLATFORM_EDITION)) {
    const userId = await seeded(demo.owner);
    const [found] = await db
      .select({ orgId: memberships.orgId })
      .from(memberships)
      .where(eq(memberships.userId, userId));
    const orgId =
      found?.orgId ??
      (
        await orgs.create(
          { kind: demo.kind, displayName: demo.displayName, legalName: demo.legalName },
          { userId, sessionId: 'ses_local_seed', hasActiveOrg: true },
        )
      ).id;
    made[demo.kind] = { userId, orgId };
  }

  const clients: Record<string, { clientId: string; clientSecret: string }> = {};
  for (const [name, permissions] of Object.entries(LOCAL_CLIENTS)) {
    const created = await createServiceClientRecord(db, { name, permissions }, clock);
    clients[name] = { clientId: created.clientId, clientSecret: created.clientSecret };
  }

  process.stdout.write(
    `${JSON.stringify({
      clients,
      customerId,
      vendorId: made.vendor?.userId,
      vendorOrgId: made.vendor?.orgId,
      sellerId: made.seller?.userId,
      sellerOrgId: made.seller?.orgId,
    })}\n`,
  );
} finally {
  await service.close();
}
