// A vendor's team (docs/design/pro-team.md): each person's own background check as others may see
// it (T4, network.md I1), and a site's supervisor, who must hold a valid check (T5).
import type { KnownEvent } from '@platform/contracts';
import { AppError, newId } from '@platform/kernel';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { backgroundReasons } from './rules';
import { backgroundChecks, networkSiteSupervisors } from './schema';
import { SYSTEM, type Actor, type BackgroundCheck, type Store, type Tx } from './store';

export interface TeamPorts {
  /**
   * Identity's active members of the organisation, their roles (pro-team.md T5) and the names they
   * gave (shown with a site's supervisor, projects.md §13 S4).
   */
  members(
    orgId: string,
  ): Promise<readonly { userId: string; role: string; displayName?: string | null | undefined }[]>;
  /** Whether the project is the organisation's to run. */
  isVendorProject(orgId: string, projectId: string): Promise<boolean>;
  /** Identity's primary verified phone of a user, where a member check's consent goes (T4). */
  phoneOf(userId: string): Promise<string | null>;
}

/** Without Identity (tests of other modules): nobody can be put on a site. */
export const noTeamPorts: TeamPorts = {
  members: () =>
    Promise.reject(new AppError('MEMBERS_UNAVAILABLE', 503, 'The team is unavailable; try again.')),
  isVendorProject: async () => false,
  phoneOf: () =>
    Promise.reject(new AppError('MEMBERS_UNAVAILABLE', 503, 'The team is unavailable; try again.')),
};

/** What the business may know of a person's check (I1): never the outcome's details. */
export type MemberCheck = 'none' | 'running' | 'valid' | 'invalid';

/** Roles that may supervise a site (T5). */
const ON_SITE = new Set(['supervisor', 'owner']);

/** T4: a member check counts once its subject was bound to the member; older rows never do. */
export const boundChecks = <T extends Pick<BackgroundCheck, 'scope' | 'subjectBoundAt'>>(
  checks: readonly T[],
): T[] => checks.filter((c) => c.scope === 'party' || c.subjectBoundAt !== null);

/** A person's checks, newest first, as one state: valid now wins over a re-check running. */
export function memberCheck(checks: readonly BackgroundCheck[], now: Date): MemberCheck {
  const reasons = backgroundReasons(boundChecks(checks), now);
  if (reasons.length === 0) return 'valid';
  if (checks.some((c) => c.status === 'requested' || c.status === 'pending')) return 'running';
  return reasons.includes('background_check_missing') ? 'none' : 'invalid';
}

export function createTeamService(store: Store, ports: TeamPorts) {
  const { db, clock } = store;

  /** The organisation's current supervisor of a site; another business's rows are never touched. */
  async function endCurrent(tx: Tx, orgId: string, projectId: string, actor: Actor) {
    return tx
      .update(networkSiteSupervisors)
      .set({ endedAt: clock.now(), endedBy: actor.id ?? null })
      .where(
        and(
          eq(networkSiteSupervisors.orgId, orgId),
          eq(networkSiteSupervisors.projectId, projectId),
          isNull(networkSiteSupervisors.endedAt),
        ),
      )
      .returning({ id: networkSiteSupervisors.id, userId: networkSiteSupervisors.userId });
  }

  /** Whether the person's own latest check is valid now (T5), counting bound checks only. */
  async function siteCleared(orgId: string, userId: string) {
    return memberCheck(await store.subjectChecksOf(orgId, userId), clock.now()) === 'valid';
  }

  return {
    siteCleared,

    /** The site's current supervisor, if an active one is assigned (crew-attendance.md C2). */
    async siteSupervisor(orgId: string, projectId: string): Promise<string | null> {
      const [row] = await db
        .select({ userId: networkSiteSupervisors.userId })
        .from(networkSiteSupervisors)
        .where(
          and(
            eq(networkSiteSupervisors.orgId, orgId),
            eq(networkSiteSupervisors.projectId, projectId),
            isNull(networkSiteSupervisors.endedAt),
          ),
        );
      return row?.userId ?? null;
    },

    /**
     * A site's supervisors, the current one first then the ended ones newest first (projects.md
     * §13 S4), with the names Identity holds for the business's active members. Identity silent:
     * the rows without names, never an error, so a project page still loads.
     */
    async siteSupervision(orgId: string, projectId: string) {
      const rows = await db
        .select()
        .from(networkSiteSupervisors)
        .where(
          and(
            eq(networkSiteSupervisors.orgId, orgId),
            eq(networkSiteSupervisors.projectId, projectId),
          ),
        )
        .orderBy(desc(networkSiteSupervisors.assignedAt), desc(networkSiteSupervisors.id))
        .limit(50);
      if (rows.length === 0) return [];
      const members = await ports.members(orgId).catch(() => []);
      const names = new Map(members.map((m) => [m.userId, m.displayName ?? null]));
      return rows
        .map((r) => ({
          userId: r.userId,
          name: names.get(r.userId) ?? null,
          from: r.assignedAt,
          to: r.endedAt,
        }))
        .sort((a, b) => Number(a.to !== null) - Number(b.to !== null));
    },

    /**
     * Everyone with a check in the business, either scope, and the sites' supervisors who are
     * still active members (a removal not yet applied from Identity's event is not shown).
     */
    async team(orgId: string) {
      const now = clock.now();
      const [rows, sites, members] = await Promise.all([
        db
          .select()
          .from(backgroundChecks)
          .where(eq(backgroundChecks.orgId, orgId))
          .orderBy(desc(backgroundChecks.createdAt), desc(backgroundChecks.id)),
        db
          .select()
          .from(networkSiteSupervisors)
          .where(
            and(eq(networkSiteSupervisors.orgId, orgId), isNull(networkSiteSupervisors.endedAt)),
          ),
        ports.members(orgId),
      ]);
      const active = new Set(members.map((m) => m.userId));
      const bySubject = new Map<string, BackgroundCheck[]>();
      for (const check of rows.map(store.toCheck)) {
        bySubject.set(check.subjectUserId, [...(bySubject.get(check.subjectUserId) ?? []), check]);
      }
      return {
        members: [...bySubject].map(([userId, checks]) => {
          const state = memberCheck(checks, now);
          const latest = boundChecks(checks).find(
            (c) => c.status === 'clear' || c.status === 'adverse',
          );
          return {
            userId,
            check: state,
            validUntil: state === 'valid' ? (latest?.validUntil ?? null) : null,
          };
        }),
        sites: sites
          .filter((s) => active.has(s.userId))
          .map((s) => ({
            projectId: s.projectId,
            userId: s.userId,
            assignedAt: s.assignedAt,
          })),
      };
    },

    /** T5: an active supervisor or owner of the business with a valid check of their own. */
    async assignSupervisor(orgId: string, projectId: string, userId: string, actor: Actor) {
      if (!(await ports.isVendorProject(orgId, projectId))) {
        throw new AppError('NOT_FOUND', 404, 'That project is not yours.');
      }
      const member = (await ports.members(orgId)).find((m) => m.userId === userId);
      if (!member || !ON_SITE.has(member.role)) {
        throw new AppError(
          'NOT_A_SUPERVISOR',
          422,
          'Only a site supervisor or an owner can be put on a site.',
        );
      }
      if (!(await siteCleared(orgId, userId))) {
        throw new AppError('CHECK_REQUIRED', 422, 'They need a clear background check first.');
      }
      return db.transaction(async (tx) => {
        await store.lock(tx, orgId);
        const ended = await endCurrent(tx, orgId, projectId, actor);
        const row = {
          id: newId('nss'),
          orgId,
          projectId,
          userId,
          assignedBy: actor.id ?? 'system',
          assignedAt: clock.now(),
        };
        await tx.insert(networkSiteSupervisors).values(row);
        await store.audit(
          tx,
          actor,
          'network.site_supervisor.assigned',
          { type: 'project', id: projectId },
          {
            userId,
            replaced: ended.map((e) => e.userId),
          },
        );
        return { projectId, userId, assignedAt: row.assignedAt };
      });
    },

    async endSupervisor(orgId: string, projectId: string, actor: Actor) {
      await db.transaction(async (tx) => {
        await store.lock(tx, orgId);
        const [ended] = await endCurrent(tx, orgId, projectId, actor);
        if (!ended) {
          throw new AppError('NOT_FOUND', 404, 'That site has no supervisor.');
        }
        await store.audit(
          tx,
          actor,
          'network.site_supervisor.ended',
          { type: 'project', id: projectId },
          {
            userId: ended.userId,
          },
        );
      });
    },

    /**
     * Identity's membership changes (pro-team.md T5): someone removed, or moved to a role that may
     * not supervise, comes off every site of the business. Applied once per event, in the
     * consumer's transaction; a replay finds nothing open and changes nothing.
     */
    async handleEvent(event: KnownEvent, tx?: Tx) {
      if (event.type !== 'identity.membership.changed.v1') return;
      const { orgId, userId, change, role } = event.data;
      if (!userId) return;
      if (change !== 'removed' && !(change === 'role_changed' && !ON_SITE.has(role))) return;
      const work = async (t: Tx) => {
        const ended = await t
          .update(networkSiteSupervisors)
          .set({ endedAt: clock.now(), endedBy: null })
          .where(
            and(
              eq(networkSiteSupervisors.orgId, orgId),
              eq(networkSiteSupervisors.userId, userId),
              isNull(networkSiteSupervisors.endedAt),
            ),
          )
          .returning({ projectId: networkSiteSupervisors.projectId });
        for (const { projectId } of ended) {
          await store.audit(
            t,
            SYSTEM,
            'network.site_supervisor.ended',
            { type: 'project', id: projectId },
            { userId, reason: change === 'removed' ? 'member_removed' : 'role_changed' },
          );
        }
      };
      if (tx) await work(tx);
      else await db.transaction(work);
    },
  };
}
