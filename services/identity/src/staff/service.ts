// Staff accounts (identity.md §4.2). Staff are provisioned by email; the IdP subject is bound at
// their first sign-in. Identity never creates staff from a sign-in on its own.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SessionService } from '../auth/sessions';
import type { IdentityCrypto } from '../crypto';
import { CITY_SLUG, STAFF_CITIES_MAX } from '@platform/contracts/cities';
import { staff, staffCities, staffCityWidenings, staffRoles, users } from '../db/schema';
import { isStaffRole, STAFF_ROLES, staffRolePermissions, type StaffRole } from '../roles';

/** What a staff member's cities become: a list of registry slugs, or every city (cities.md C7). */
export type CityChoice = { cities: readonly string[] } | { allCities: true };

/** A staff member's cities after a change; `pending` while widening waits for a second admin. */
export interface CityScope {
  allCities: boolean;
  cities: string[];
  pending: boolean;
}

export const normaliseEmail = (email: string): string => email.trim().toLowerCase();
export const emailDomain = (email: string): string => normaliseEmail(email).split('@')[1] ?? '';
export const staffEmailHash = (crypto: IdentityCrypto, email: string): string =>
  crypto.lookupHash(`email:${normaliseEmail(email)}`);
/** A plausible email address once normalised; the IdP proves it at first sign-in. */
export const isStaffEmail = (email: string): boolean =>
  /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normaliseEmail(email));

export interface ProvisionInput {
  email: string;
  displayName: string;
  roles: readonly StaffRole[];
  createdBy?: string;
  requestId?: string;
  /**
   * The cities of the admin provisioning them, when that admin is scoped to cities (cities.md
   * I9): the new person works only there. Absent: every city, as for an unscoped admin.
   */
  cities?: readonly string[] | undefined;
}

/** Who granted the roles and who is audited: the admin, or the system. */
function provenance(input: ProvisionInput) {
  if (input.createdBy) {
    const actor = { type: 'staff', id: input.createdBy } as const;
    return { grantedBy: input.createdBy, actor, action: 'staff.provisioned', after: {} };
  }
  const actor = { type: 'system' } as const;
  return { grantedBy: 'system', actor, action: 'staff.provisioned', after: {} };
}

/** Creates a staff account (user + staff row + roles). Used by the admin API and the CLI. */
export async function provisionStaff(
  db: Db,
  crypto: IdentityCrypto,
  input: ProvisionInput,
  clock: Clock,
  options: { emailDomains?: readonly string[] } = {},
): Promise<{ userId: string }> {
  const email = normaliseEmail(input.email);
  if (!isStaffEmail(email)) {
    throw new AppError('CONTACT_INVALID', 400, 'That email is not valid.');
  }
  if (options.emailDomains && !options.emailDomains.includes(emailDomain(email))) {
    throw new AppError('DOMAIN_NOT_ALLOWED', 400, 'Staff must use a company email address.');
  }
  if (input.roles.some((role) => !isStaffRole(role))) {
    throw new AppError('VALIDATION_FAILED', 400, 'Unknown staff role.');
  }
  const cities = input.cities === undefined ? undefined : [...new Set(input.cities)].sort();
  if (
    cities !== undefined &&
    (cities.length === 0 ||
      cities.length > STAFF_CITIES_MAX ||
      cities.some((city) => !CITY_SLUG.test(city)))
  ) {
    throw new AppError('VALIDATION_FAILED', 400, 'Name one or more cities by their slugs.');
  }
  const emailHash = staffEmailHash(crypto, email);
  const now = clock.now();
  const userId = newId('usr');
  const { grantedBy, actor, action, after } = provenance(input);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ userId: staff.userId })
      .from(staff)
      .where(eq(staff.emailHash, emailHash));
    if (existing)
      throw new AppError('STAFF_EXISTS', 409, 'A staff account with that email exists.');
    await tx.insert(users).values({
      id: userId,
      displayName: input.displayName,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(staff).values({
      userId,
      emailHash,
      emailEnc: crypto.encrypt(email),
      emailDomain: emailDomain(email),
      createdAt: now,
      updatedAt: now,
    });
    if (input.roles.length > 0) {
      await tx
        .insert(staffRoles)
        .values(input.roles.map((role) => ({ userId, role, grantedBy, grantedAt: now })));
    }
    await writeAudit(
      tx,
      {
        actor,
        action,
        aggregate: { type: 'staff', id: userId },
        after: { roles: input.roles, ...after },
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      clock,
    );
    if (cities !== undefined) {
      // I9: a scoped admin's new person works only in that admin's cities, never every city.
      await tx
        .insert(staffCities)
        .values(cities.map((city) => ({ userId, city, grantedBy, grantedAt: now })));
      await writeAudit(
        tx,
        {
          actor,
          action: 'staff.cities.changed',
          aggregate: { type: 'staff', id: userId },
          after: { cities },
          ...(input.requestId ? { requestId: input.requestId } : {}),
        },
        clock,
      );
    }
    return { userId };
  });
}

/** The staff roles that change people's roles and cities (`roles:assign`). */
const ASSIGNING_ROLES = (Object.keys(STAFF_ROLES) as StaffRole[]).filter((role) =>
  staffRolePermissions(role).includes('roles:assign'),
);

/**
 * H2: widening someone to every city takes two admins who work in every city themselves, so at
 * least this many active, unscoped holders of `roles:assign` always remain.
 */
const UNSCOPED_ADMINS_MIN = 2;

/** The staff member changing someone, with their cities when they are scoped (cities.md I9). */
export interface StaffActor {
  userId: string;
  requestId?: string;
  /** Absent: they work in every city. */
  cities?: readonly string[] | undefined;
}

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  sessions: SessionService;
  /** When set, provisioning only accepts these email domains. */
  emailDomains?: readonly string[] | undefined;
}

export function createStaffService({ db, crypto, clock, sessions, emailDomains }: Deps) {
  /** Serialises admin-count checks across concurrent requests. */
  const lockStaffAdmin = (tx: Tx) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext('identity.staff_admins'))`);

  async function activeAdminIds(tx: Tx): Promise<string[]> {
    const rows = await tx
      .select({ userId: staffRoles.userId })
      .from(staffRoles)
      .innerJoin(staff, eq(staff.userId, staffRoles.userId))
      .where(and(eq(staffRoles.role, 'admin'), eq(staff.status, 'active')));
    return rows.map((row) => row.userId);
  }

  /** The active holders of `roles:assign` who work in every city (no `staff_cities` rows). */
  async function unscopedAssigners(tx: Tx): Promise<string[]> {
    const holders = await tx
      .selectDistinct({ userId: staffRoles.userId })
      .from(staffRoles)
      .innerJoin(staff, eq(staff.userId, staffRoles.userId))
      .where(and(inArray(staffRoles.role, ASSIGNING_ROLES), eq(staff.status, 'active')));
    const ids = holders.map((row) => row.userId);
    if (ids.length === 0) return [];
    const scoped = new Set(
      (
        await tx
          .selectDistinct({ userId: staffCities.userId })
          .from(staffCities)
          .where(inArray(staffCities.userId, ids))
      ).map((row) => row.userId),
    );
    return ids.filter((id) => !scoped.has(id));
  }

  async function requireStaff(tx: Tx, userId: string) {
    const [member] = await tx.select().from(staff).where(eq(staff.userId, userId));
    if (!member) throw new AppError('NOT_FOUND', 404, 'Staff member not found.');
    return member;
  }

  const lastAdmin = () =>
    new AppError('LAST_ADMIN', 409, 'There must always be at least one active admin.');

  /** The cities a person works in, sorted; none means every city (cities.md C7). */
  async function citiesOf(tx: Tx, userId: string): Promise<string[]> {
    const rows = await tx
      .select({ city: staffCities.city })
      .from(staffCities)
      .where(eq(staffCities.userId, userId));
    return rows.map((r) => r.city).sort();
  }

  /**
   * I9: a scoped actor changes the cities, roles or status of only people whose current cities are
   * all within their own; a person who works in every city is wider than any scope. Their own
   * cities are within their own, so a scoped admin may change their own roles or disable
   * themself (their own cities they never change). Returns the person's cities.
   */
  async function requireWithinScope(tx: Tx, userId: string, actor: StaffActor) {
    const cities = await citiesOf(tx, userId);
    if (actor.cities !== undefined) {
      const own = new Set(actor.cities);
      if (cities.length === 0 || cities.some((city) => !own.has(city))) {
        throw new AppError(
          'SCOPE_WIDER',
          403,
          'You can change only people who work in your cities alone.',
        );
      }
    }
    return cities;
  }

  /**
   * H2: refuses a change that leaves the person without `roles:assign` in every city when they are
   * one of the last two active unscoped holders, so two always remain who can widen anyone.
   */
  async function keepUnscopedAdmins(tx: Tx, userId: string) {
    const unscoped = await unscopedAssigners(tx);
    if (unscoped.includes(userId) && unscoped.length <= UNSCOPED_ADMINS_MIN) {
      throw new AppError(
        'LAST_UNSCOPED_ADMIN',
        409,
        `At least ${UNSCOPED_ADMINS_MIN} admins must work in every city.`,
      );
    }
  }

  return {
    provision: (input: ProvisionInput) =>
      provisionStaff(db, crypto, input, clock, emailDomains ? { emailDomains } : {}),

    async list() {
      const rows = await db
        .select({
          userId: staff.userId,
          displayName: users.displayName,
          status: staff.status,
          subject: staff.oidcSubject,
        })
        .from(staff)
        .innerJoin(users, eq(users.id, staff.userId));
      const ids = rows.map((row) => row.userId);
      const [roleRows, cityRows, widenings] = ids.length
        ? await Promise.all([
            db.select().from(staffRoles).where(inArray(staffRoles.userId, ids)),
            db.select().from(staffCities).where(inArray(staffCities.userId, ids)),
            db.select().from(staffCityWidenings).where(inArray(staffCityWidenings.userId, ids)),
          ])
        : [[], [], []];
      return rows.map((row) => ({
        userId: row.userId,
        displayName: row.displayName,
        status: row.status,
        signedInBefore: row.subject !== null,
        roles: roleRows
          .filter((r) => r.userId === row.userId)
          .map((r) => r.role)
          .sort(),
        /** The cities they work in; empty with `allCities` (cities.md C7). */
        cities: cityRows
          .filter((r) => r.userId === row.userId)
          .map((r) => r.city)
          .sort(),
        allCities: !cityRows.some((r) => r.userId === row.userId),
        /** Widening to every city waits for a second admin. */
        widening: widenings.find((w) => w.userId === row.userId)?.requestedBy ?? null,
      }));
    },

    /**
     * A staff member's roles. A scoped actor changes only people within their cities (I9), so
     * never grants a role to, or takes one from, someone who works in every city; removing every
     * `roles:assign` role from one of the last two unscoped holders is refused (H2).
     */
    async setRoles(userId: string, roles: readonly StaffRole[], actor: StaffActor) {
      const sorted = [...new Set(roles)].sort();
      await db.transaction(async (tx) => {
        await lockStaffAdmin(tx);
        const member = await requireStaff(tx, userId);
        await requireWithinScope(tx, userId, actor);
        const admins = await activeAdminIds(tx);
        if (
          member.status === 'active' &&
          admins.includes(userId) &&
          !sorted.includes('admin') &&
          admins.length === 1
        ) {
          throw lastAdmin();
        }
        if (!sorted.some((role) => ASSIGNING_ROLES.includes(role))) {
          await keepUnscopedAdmins(tx, userId);
        }
        await tx.delete(staffRoles).where(eq(staffRoles.userId, userId));
        if (sorted.length > 0) {
          await tx.insert(staffRoles).values(
            sorted.map((role) => ({
              userId,
              role,
              grantedBy: actor.userId,
              grantedAt: clock.now(),
            })),
          );
        }
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: actor.userId },
            action: 'staff.roles.changed',
            aggregate: { type: 'staff', id: userId },
            after: { roles: sorted },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
      });
      sessions.invalidateUser(userId);
      return sorted;
    },

    /**
     * The cities a staff member works in (docs/design/cities.md C7, H2). A list of registry slugs
     * narrows them to those cities and applies at once; `allCities` widens them to every city and
     * takes two people: the first asks, a second approves. Nobody changes their own scope, and a
     * scoped actor gives only cities within their own and never every city. Identity checks the
     * slugs' form only: core-api owns the registry, and a slug it does not know narrows the
     * person to nothing there. The person's cached principal is dropped.
     */
    async setCities(userId: string, choice: CityChoice, actor: StaffActor): Promise<CityScope> {
      if (actor.userId === userId) {
        throw new AppError('OWN_SCOPE', 403, 'Another admin changes your cities.');
      }
      if (actor.cities !== undefined) {
        const own = new Set(actor.cities);
        if ('allCities' in choice || choice.cities.some((city) => !own.has(city))) {
          throw new AppError('SCOPE_WIDER', 403, 'You can give only cities you work in yourself.');
        }
      }
      const request = actor.requestId ? { requestId: actor.requestId } : {};
      const audit = (tx: Tx, action: string, before: unknown, after: unknown) =>
        writeAudit(
          tx,
          {
            actor: { type: 'staff', id: actor.userId },
            action,
            aggregate: { type: 'staff', id: userId },
            before,
            after,
            ...request,
          },
          clock,
        );
      const scope = await db.transaction(async (tx): Promise<CityScope> => {
        // The unscoped admins are counted under the lock that role changes and disabling take.
        await lockStaffAdmin(tx);
        await requireStaff(tx, userId);
        // One change to a person's scope at a time.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`staff_cities:${userId}`}))`);
        // I9: a scoped actor changes only people whose cities are all theirs.
        const before = await requireWithinScope(tx, userId, actor);
        // H2: narrowing one of the last unscoped admins would leave nobody to widen anyone.
        if (!('allCities' in choice) && before.length === 0) {
          await keepUnscopedAdmins(tx, userId);
        }
        const [pending] = await tx
          .select()
          .from(staffCityWidenings)
          .where(eq(staffCityWidenings.userId, userId));
        if ('allCities' in choice) {
          if (before.length === 0) return { allCities: true, cities: [], pending: false };
          if (!pending) {
            await tx
              .insert(staffCityWidenings)
              .values({ userId, requestedBy: actor.userId, requestedAt: clock.now() });
            await audit(
              tx,
              'staff.cities.widening_requested',
              { cities: before },
              { allCities: true },
            );
            return { allCities: false, cities: before, pending: true };
          }
          if (pending.requestedBy === actor.userId) {
            throw new AppError(
              'OWN_REQUEST',
              409,
              'Another admin approves widening a person to every city.',
            );
          }
          await tx.delete(staffCities).where(eq(staffCities.userId, userId));
          await tx.delete(staffCityWidenings).where(eq(staffCityWidenings.userId, userId));
          await audit(
            tx,
            'staff.cities.widened',
            { cities: before },
            { allCities: true, requestedBy: pending.requestedBy },
          );
          return { allCities: true, cities: [], pending: false };
        }
        const sorted = [...new Set(choice.cities)].sort();
        if (
          sorted.length === 0 ||
          sorted.length > STAFF_CITIES_MAX ||
          sorted.some((city) => !CITY_SLUG.test(city))
        ) {
          throw new AppError('VALIDATION_FAILED', 400, 'Name one or more cities by their slugs.');
        }
        await tx.delete(staffCities).where(eq(staffCities.userId, userId));
        await tx.delete(staffCityWidenings).where(eq(staffCityWidenings.userId, userId));
        await tx.insert(staffCities).values(
          sorted.map((city) => ({
            userId,
            city,
            grantedBy: actor.userId,
            grantedAt: clock.now(),
          })),
        );
        await audit(
          tx,
          'staff.cities.changed',
          before.length === 0 ? { allCities: true } : { cities: before },
          { cities: sorted },
        );
        return { allCities: false, cities: sorted, pending: false };
      });
      sessions.invalidateUser(userId);
      return scope;
    },

    /**
     * Disables a staff member and ends their sessions. A scoped actor disables only people within
     * their cities (I9); disabling one of the last two unscoped `roles:assign` holders is refused
     * (H2).
     */
    async disable(userId: string, actor: StaffActor) {
      await db.transaction(async (tx) => {
        await lockStaffAdmin(tx);
        await requireStaff(tx, userId);
        await requireWithinScope(tx, userId, actor);
        const admins = await activeAdminIds(tx);
        if (admins.includes(userId) && admins.length === 1) throw lastAdmin();
        await keepUnscopedAdmins(tx, userId);
        await tx
          .update(staff)
          .set({ status: 'disabled', updatedAt: clock.now() })
          .where(eq(staff.userId, userId));
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: actor.userId },
            action: 'staff.disabled',
            aggregate: { type: 'staff', id: userId },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
      });
      await sessions.revokeAllForUser({
        userId,
        reason: 'staff_revoked',
        actor: { type: 'staff', id: actor.userId },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      sessions.invalidateUser(userId);
    },
  };
}

export type StaffService = ReturnType<typeof createStaffService>;
