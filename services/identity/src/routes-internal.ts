// Service-to-service routes (identity.md §4.5): token exchange, JWKS, introspection, and the
// verified contacts and the language Communications needs to deliver a message.
import { isPermission } from '@platform/authz';
import type { ZodApp } from '@platform/http';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { issueServiceToken } from './auth/service-clients';
import { SERVICE_TOKEN, type ServiceTokenSigner } from './auth/service-tokens';
import type { SessionService } from './auth/sessions';
import type { IdentityCrypto } from './crypto';
import {
  identities,
  memberships,
  organisations,
  staff,
  staffCities,
  staffRoles,
  users,
} from './db/schema';
import { staffRolePermissions } from './roles';

const OrgRef = z.object({ id: z.string(), kind: z.string(), role: z.string() });

export const PrincipalSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('user'),
    userId: z.string(),
    sessionId: z.string(),
    activeOrg: OrgRef.optional(),
    memberships: z.array(z.object({ orgId: z.string(), kind: z.string(), role: z.string() })),
    permissions: z.array(z.string()),
  }),
  z.object({
    kind: z.literal('staff'),
    userId: z.string(),
    sessionId: z.string(),
    roles: z.array(z.string()),
    permissions: z.array(z.string()),
    /** The cities this person works in (cities.md C7); absent: every city. */
    cities: z.array(z.string()).optional(),
  }),
  z.object({ kind: z.literal('service'), clientId: z.string(), permissions: z.array(z.string()) }),
]);

/** The most staff one answer about a permission lists (TP-13): a company's Ops, not a crowd. */
const STAFF_FACTS_MAX = 500;

const Jwk = z.object({
  kty: z.string(),
  crv: z.string(),
  x: z.string(),
  y: z.string(),
  kid: z.string(),
  alg: z.string(),
  use: z.string(),
});

export function registerInternalRoutes(
  app: ZodApp,
  deps: { db: Db; crypto: IdentityCrypto; signer: ServiceTokenSigner; sessions: SessionService },
): void {
  /**
   * A user's verified contacts, primary first; organisations expand to their active owners. A
   * staff member without a verified email of their own is reached at their work address.
   */
  async function resolveRecipients(refs: string[]) {
    const orgRefs = refs.filter((ref) => ref.startsWith('org_'));
    const owners = orgRefs.length
      ? await deps.db
          .select({ orgId: memberships.orgId, userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              inArray(memberships.orgId, orgRefs),
              eq(memberships.role, 'owner'),
              eq(memberships.status, 'active'),
            ),
          )
      : [];
    const targets = [
      ...refs.filter((ref) => ref.startsWith('usr_')).map((ref) => ({ ref, userId: ref })),
      ...owners.flatMap((o) => (o.userId ? [{ ref: o.orgId, userId: o.userId }] : [])),
    ];
    const userIds = [...new Set(targets.map((t) => t.userId))];
    const rows = userIds.length
      ? await deps.db
          .select()
          .from(identities)
          .where(and(inArray(identities.userId, userIds), isNotNull(identities.verifiedAt)))
          .orderBy(desc(identities.isPrimary), asc(identities.createdAt))
      : [];
    const first = (userId: string, kind: 'phone' | 'email') => {
      const row = rows.find((r) => r.userId === userId && r.kind === kind);
      return row ? deps.crypto.decrypt(row.valueEnc) : null;
    };
    const withoutEmail = userIds.filter(
      (id) => !rows.some((r) => r.userId === id && r.kind === 'email'),
    );
    const work = withoutEmail.length
      ? await deps.db
          .select({ userId: staff.userId, emailEnc: staff.emailEnc })
          .from(staff)
          .where(and(inArray(staff.userId, withoutEmail), eq(staff.status, 'active')))
      : [];
    const workEmail = (userId: string) => {
      const row = work.find((w) => w.userId === userId);
      return row ? deps.crypto.decrypt(row.emailEnc) : null;
    };
    // The language Comms writes in (R3-02, docs/design/i18n.md §5).
    const languages = userIds.length
      ? await deps.db
          .select({ id: users.id, locale: users.locale })
          .from(users)
          .where(inArray(users.id, userIds))
      : [];
    const localeOf = (userId: string) =>
      languages.find((row) => row.id === userId)?.locale ?? 'en-IN';
    // The kinds of organisation each person works in: Comms links a message into their app.
    const memberOf = userIds.length
      ? await deps.db
          .selectDistinct({ userId: memberships.userId, kind: organisations.kind })
          .from(memberships)
          .innerJoin(organisations, eq(organisations.id, memberships.orgId))
          .where(and(inArray(memberships.userId, userIds), eq(memberships.status, 'active')))
          .orderBy(asc(organisations.kind))
      : [];
    const orgKindsOf = (userId: string) =>
      memberOf.filter((row) => row.userId === userId).map((row) => row.kind as string);
    return targets.map((t) => ({
      ref: t.ref,
      userId: t.userId,
      email: first(t.userId, 'email') ?? workEmail(t.userId),
      phone: first(t.userId, 'phone'),
      locale: localeOf(t.userId),
      orgKinds: orgKindsOf(t.userId),
    }));
  }

  app.post(
    '/internal/recipients',
    {
      config: { auth: { permission: 'users:contacts:read', kinds: ['service'] } },
      schema: {
        operationId: 'resolveRecipients',
        tags: ['internal'],
        body: z.object({
          refs: z
            .array(z.string().regex(/^(usr|org)_[0-9A-HJKMNP-TV-Z]{26}$/))
            .min(1)
            .max(50),
        }),
        response: {
          200: z.object({
            recipients: z.array(
              z.object({
                ref: z.string(),
                userId: z.string(),
                email: z.string().nullable(),
                phone: z.string().nullable(),
                /** The person's language tag (`en-IN`, `hi-IN`, `kn-IN`). */
                locale: z.string(),
                /** The kinds of organisation the person is an active member of, in order. */
                orgKinds: z.array(z.string()),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({ recipients: await resolveRecipients(request.body.refs) }),
  );

  // Growth counts a referral only for an account made just before it (growth.md G1).
  app.post(
    '/internal/subjects/facts',
    {
      config: { auth: { permission: 'subjects:facts:read', kinds: ['service'] } },
      schema: {
        operationId: 'subjectFacts',
        tags: ['internal'],
        body: z.object({
          refs: z
            .array(z.string().regex(/^(usr|org)_[0-9A-HJKMNP-TV-Z]{26}$/))
            .min(1)
            .max(50),
        }),
        response: {
          200: z.object({
            subjects: z.array(
              z.object({
                ref: z.string(),
                createdAt: z.iso.datetime(),
                /** An organisation's kind; null for a user. */
                orgKind: z.string().nullable(),
                /** An organisation's active members (growth.md G1); empty for a user. */
                memberIds: z.array(z.string()),
                /**
                 * The same members with their roles (pro-team.md T5) and the name they gave, for
                 * a site's supervisor shown to the customer and Ops (projects.md §13 S4).
                 */
                members: z.array(
                  z.object({
                    userId: z.string(),
                    role: z.string(),
                    displayName: z.string().nullable(),
                  }),
                ),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const userIds = request.body.refs.filter((ref) => ref.startsWith('usr_'));
      const orgIds = request.body.refs.filter((ref) => ref.startsWith('org_'));
      const [people, orgs] = await Promise.all([
        userIds.length
          ? deps.db
              .select({ id: users.id, createdAt: users.createdAt })
              .from(users)
              .where(inArray(users.id, userIds))
          : [],
        orgIds.length
          ? deps.db
              .select({
                id: organisations.id,
                kind: organisations.kind,
                createdAt: organisations.createdAt,
              })
              .from(organisations)
              .where(inArray(organisations.id, orgIds))
          : [],
      ]);
      const members = orgIds.length
        ? await deps.db
            .select({
              orgId: memberships.orgId,
              userId: memberships.userId,
              role: memberships.role,
              displayName: users.displayName,
            })
            .from(memberships)
            .leftJoin(users, eq(users.id, memberships.userId))
            .where(and(inArray(memberships.orgId, orgIds), eq(memberships.status, 'active')))
        : [];
      return {
        subjects: [
          ...people.map((u) => ({
            ref: u.id,
            createdAt: u.createdAt.toISOString(),
            orgKind: null,
            memberIds: [],
            members: [],
          })),
          ...orgs.map((o) => ({
            ref: o.id,
            createdAt: o.createdAt.toISOString(),
            orgKind: o.kind,
            memberIds: members.flatMap((m) => (m.orgId === o.id && m.userId ? [m.userId] : [])),
            members: members.flatMap((m) =>
              m.orgId === o.id && m.userId
                ? [{ userId: m.userId, role: m.role, displayName: m.displayName ?? null }]
                : [],
            ),
          })),
        ],
      };
    },
  );

  /**
   * Staff and one permission (projects.md §11, TP-13): for the ids given, each staff member's
   * name, whether they are active and hold the permission, and their cities (null: every city);
   * without ids, every active staff member who holds it. Ids that are not staff are left out.
   */
  async function staffFacts(permission: string, userIds: readonly string[] | undefined) {
    const people = await deps.db
      .select({ userId: staff.userId, displayName: users.displayName, status: staff.status })
      .from(staff)
      .innerJoin(users, eq(users.id, staff.userId))
      .where(userIds ? inArray(staff.userId, [...userIds]) : eq(staff.status, 'active'));
    const ids = people.map((p) => p.userId);
    const [roleRows, cityRows] = ids.length
      ? await Promise.all([
          deps.db.select().from(staffRoles).where(inArray(staffRoles.userId, ids)),
          deps.db.select().from(staffCities).where(inArray(staffCities.userId, ids)),
        ])
      : [[], []];
    const facts = people.map((p) => {
      const cities = cityRows
        .filter((r) => r.userId === p.userId)
        .map((r) => r.city)
        .sort();
      const holds = roleRows
        .filter((r) => r.userId === p.userId)
        .some((r) => (staffRolePermissions(r.role) as readonly string[]).includes(permission));
      return {
        userId: p.userId,
        displayName: p.displayName,
        active: p.status === 'active',
        holds,
        cities: cities.length > 0 ? cities : null,
      };
    });
    if (userIds) return facts;
    return facts
      .filter((f) => f.active && f.holds)
      .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? ''))
      .slice(0, STAFF_FACTS_MAX);
  }

  app.post(
    '/internal/staff/facts',
    {
      config: { auth: { permission: 'staff:facts:read', kinds: ['service'] } },
      schema: {
        operationId: 'staffFacts',
        tags: ['internal'],
        body: z.object({
          /** A registered permission, e.g. `projects:manage`. */
          permission: z.string().max(80).refine(isPermission, 'not a registered permission'),
          userIds: z
            .array(z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/))
            .min(1)
            .max(100)
            .optional(),
        }),
        response: {
          200: z.object({
            staff: z.array(
              z.object({
                userId: z.string(),
                displayName: z.string().nullable(),
                active: z.boolean(),
                /** Whether their roles grant the permission asked about. */
                holds: z.boolean(),
                /** The cities they work in (cities.md C7); null: every city. */
                cities: z.array(z.string()).nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      staff: await staffFacts(request.body.permission, request.body.userIds),
    }),
  );

  // Public at the HTTP layer because the client authenticates with its credentials in the body.
  app.post(
    '/internal/service-token',
    {
      config: { auth: { public: true }, rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        operationId: 'issueServiceToken',
        tags: ['internal'],
        body: z.object({ clientId: z.string().max(64), clientSecret: z.string().min(20).max(200) }),
        response: {
          200: z.object({
            accessToken: z.string(),
            tokenType: z.literal('Bearer'),
            expiresIn: z.number().int(),
          }),
        },
      },
    },
    async (request) => ({
      accessToken: await issueServiceToken(deps.db, deps.signer, request.body),
      tokenType: 'Bearer' as const,
      expiresIn: SERVICE_TOKEN.ttlSeconds,
    }),
  );

  app.get(
    '/.well-known/jwks.json',
    {
      config: { auth: { public: true } },
      schema: {
        operationId: 'getJwks',
        tags: ['internal'],
        response: { 200: z.object({ keys: z.array(Jwk) }) },
      },
    },
    async (_request, reply) => {
      reply.header('cache-control', 'public, max-age=300');
      return deps.signer.jwks as { keys: z.infer<typeof Jwk>[] };
    },
  );

  app.post(
    '/internal/introspect',
    {
      config: { auth: { permission: 'sessions:introspect', kinds: ['service'] } },
      schema: {
        operationId: 'introspect',
        tags: ['internal'],
        body: z.object({ token: z.string().max(4096) }),
        response: {
          200: z.union([
            z.object({ active: z.literal(true), principal: PrincipalSchema }),
            z.object({ active: z.literal(false) }),
          ]),
        },
      },
    },
    async (request) => {
      const principal = await deps.sessions.resolve(request.body.token);
      return principal
        ? {
            active: true as const,
            principal: { ...principal, permissions: [...principal.permissions] },
          }
        : { active: false as const };
    },
  );
}
