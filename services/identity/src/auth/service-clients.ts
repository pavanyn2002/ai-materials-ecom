// Service clients: other services authenticate to Identity with an id and a secret and receive
// a service token. Secrets are 32 random bytes, shown once, stored as SHA-256.
import { timingSafeEqual } from 'node:crypto';
import { isPermission } from '@platform/authz';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { randomToken, sha256 } from '../crypto';
import { serviceClients } from '../db/schema';
import type { ServiceTokenSigner } from './service-tokens';

export interface NewServiceClient {
  clientId: string;
  /** Shown once; only its hash is stored. */
  clientSecret: string;
}

export async function createServiceClientRecord(
  db: Db,
  input: { name: string; permissions: readonly string[]; createdBy?: string },
  clock: Clock,
): Promise<NewServiceClient> {
  const unknown = input.permissions.filter((permission) => !isPermission(permission));
  if (unknown.length > 0) throw new Error(`unknown permission(s): ${unknown.join(', ')}`);
  const clientId = newId('svc');
  const clientSecret = randomToken();
  await db.transaction(async (tx) => {
    await tx.insert(serviceClients).values({
      id: clientId,
      name: input.name,
      secretHash: sha256(clientSecret),
      permissions: [...input.permissions],
      rotatedAt: clock.now(),
    });
    await writeAudit(
      tx,
      {
        actor: input.createdBy ? { type: 'staff', id: input.createdBy } : { type: 'system' },
        action: 'service_client.created',
        aggregate: { type: 'service_client', id: clientId },
        after: { name: input.name, permissions: input.permissions },
      },
      clock,
    );
  });
  return { clientId, clientSecret };
}

/** Who each platform service is to Identity, and what it may do. */
export const PLATFORM_CLIENTS: Readonly<Record<string, readonly string[]>> = {
  // Each reads core-api's settings at a document's instant (configuration.md §6); Payments also
  // a registered party's name and address for {Brand}'s e-invoice to it (R3-18).
  payments: [
    'sessions:introspect',
    'media:render',
    'config:internal:read',
    'network:registration:read',
  ],
  comms: [
    'sessions:introspect',
    'users:contacts:read',
    'templates:read',
    'config:internal:read',
    // Applications started on WhatsApp become drafts at core-api (whatsapp-onboarding.md §4).
    'network:drafts:write',
  ],
  'core-api': [
    'sessions:introspect',
    // Sellers' API keys on the seller API (docs/design/seller-api.md §4.1).
    'apikeys:verify',
    'payments:submerchant:create',
    'payments:submerchant:read',
    // Milestone holds: funding, release with the breakdown, auto-release, disputes, refunds
    // (docs/design/milestones.md §4), and the payee's gross for 194-O: the tax summary only,
    // never the returns with full PANs (SVC-13).
    'payments:intent:create',
    // A bank transfer's progress on the customer's funding page (bank-transfers.md §3).
    'payments:intent:read',
    'payments:hold:read',
    'payments:hold:release',
    'payments:hold:schedule',
    'payments:hold:dispute',
    'payments:hold:refund',
    'payments:tax:summary',
    // Workers' wage payouts from a business's approved wage runs (wage-payouts.md, FN TP-04).
    'payments:wage_payouts:write',
    'comms:conversations:read',
    // Growth's referrals count for new accounts only (growth.md G1).
    'subjects:facts:read',
    // Calendar invites to a booking's customer and staff member (video-meetings.md §3).
    'users:contacts:read',
    // Project threads: core-api checks who may see the project (project-home.md H5).
    'comms:threads:write',
    'addresses:read',
    // Pro's money pages read a vendor's statement, invoices and links (pro-app.md §4).
    'payments:payee:read',
    'payments:invoice:read',
    'payments:link:create',
    // Materials orders: the seller's goods invoice at dispatch and its credit notes (R1-11).
    'payments:invoice:issue',
    // The Pro subscription's billing (pro-subscription.md §4).
    'payments:subscription:manage',
    'payments:subscription:read',
    // Data rights: the person's fresh step-up, and Identity's part in export and erasure
    // (data-rights.md §4.2).
    'sessions:step_up:read',
    'privacy:data:export',
    'privacy:data:erase',
    // Automations' notifications through Comms' send (adaptability.md §6.3, R3-28).
    'comms:send:direct',
    // Provider instances of Payments' and Comms' kinds are tested there (adaptability.md §8).
    'providers:internal:test',
    // Who may own a project, and its owners' names (projects.md §11, TP-13).
    'staff:facts:read',
    // A customer's statement of their payments and refunds, for the web (TF-UI-11).
    'payments:customer:read',
  ],
  workers: ['sessions:introspect', 'media:process'],
  // The indexer reads findable products from core-api's export (docs/design/search.md §6).
  search: ['sessions:introspect', 'catalogue:export', 'config:internal:read'],
  // The storefront reports per-product counts to core-api (docs/design/seller-analytics.md A3).
  web: ['storefront:signals'],
};

/**
 * The smoke suite's client (R0-14 locally, R0-16 on staging): it plays Projects, Commerce and
 * Vendor Network, and sends one email to the SES test inbox. Never created in production.
 */
export const SMOKE_CLIENT: readonly string[] = [
  'payments:intent:create',
  'payments:intent:read',
  'payments:hold:read',
  'payments:hold:release',
  'payments:hold:refund',
  'payments:hold:schedule',
  'payments:submerchant:create',
  'payments:submerchant:read',
  'ledger:entry:create',
  'ledger:balance:read',
  'comms:send:direct',
  'media:render',
];

/**
 * Creates the named client, or gives an existing one a new secret and the given permissions; the
 * old secret stops working at once. Used by the AWS bootstrap and rotation (infra/docs).
 */
export async function rotateServiceClient(
  db: Db,
  input: { name: string; permissions: readonly string[] },
  clock: Clock,
): Promise<NewServiceClient> {
  const [existing] = await db
    .select({ id: serviceClients.id })
    .from(serviceClients)
    .where(eq(serviceClients.name, input.name));
  if (!existing) return createServiceClientRecord(db, input, clock);
  const unknown = input.permissions.filter((permission) => !isPermission(permission));
  if (unknown.length > 0) throw new Error(`unknown permission(s): ${unknown.join(', ')}`);
  const clientSecret = randomToken();
  await db.transaction(async (tx) => {
    await tx
      .update(serviceClients)
      .set({
        secretHash: sha256(clientSecret),
        permissions: [...input.permissions],
        rotatedAt: clock.now(),
      })
      .where(eq(serviceClients.id, existing.id));
    await writeAudit(
      tx,
      {
        actor: { type: 'system' },
        action: 'service_client.rotated',
        aggregate: { type: 'service_client', id: existing.id },
        after: { name: input.name, permissions: input.permissions },
      },
      clock,
    );
  });
  return { clientId: existing.id, clientSecret };
}

const invalidClient = () =>
  new AppError('INVALID_CLIENT', 401, 'Client credentials are not valid.');

/** Exchanges client credentials for a service token. */
export async function issueServiceToken(
  db: Db,
  signer: ServiceTokenSigner,
  credentials: { clientId: string; clientSecret: string },
): Promise<string> {
  const [client] = await db
    .select()
    .from(serviceClients)
    .where(eq(serviceClients.id, credentials.clientId));
  const given = Buffer.from(sha256(credentials.clientSecret), 'hex');
  const expected = Buffer.from(client?.secretHash ?? '0'.repeat(64), 'hex');
  const matches = given.length === expected.length && timingSafeEqual(given, expected);
  if (!client || !matches || client.status !== 'active') throw invalidClient();
  return signer.sign({ clientId: client.id, permissions: client.permissions.filter(isPermission) });
}
