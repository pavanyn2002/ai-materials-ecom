// Read endpoints the Ops console needs (plan R0-09): who the signed-in staff member is, the audit
// trail with filters, and organisation search for the global search box. Staff only.
import { requirePrincipal } from '@platform/authz';
import { auditLog } from '@platform/db-kit';
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, ilike, like, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { organisations, users } from './db/schema';

const Id = z.string().max(64);
const PAGE = 50;

/** `%` and `_` typed into a search box are literal characters, not wildcards. */
const literal = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The audit list's cursor: the last entry's time and id (`<time>|<id>`), so entries written in the
 * same millisecond as the page's last one are not skipped. A bare time, the older form, still reads.
 */
const CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z(\|[\w-]{1,64})?$/;
export const auditCursor = {
  schema: z
    .string()
    .max(100)
    .regex(CURSOR)
    .refine((value) => !Number.isNaN(Date.parse(value.split('|')[0] ?? '')), 'a real time'),
  of: (row: { createdAt: Date; id: string }): string => `${row.createdAt.toISOString()}|${row.id}`,
  parse(value: string): { at: Date; id: string | null } {
    const [time = '', id] = value.split('|');
    return { at: new Date(time), id: id ?? null };
  },
};

export function registerOpsRoutes(app: ZodApp, deps: { db: Db }): void {
  const { db } = deps;

  app.get(
    '/admin/me',
    {
      config: { auth: { authenticated: true, kinds: ['staff'] } },
      schema: {
        operationId: 'getStaffMe',
        tags: ['admin'],
        response: {
          200: z.object({
            userId: z.string(),
            displayName: z.string().nullable(),
            roles: z.array(z.string()),
            permissions: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request);
      if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
      const [user] = await db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, principal.userId));
      return {
        userId: principal.userId,
        displayName: user?.displayName ?? null,
        roles: [...principal.roles],
        permissions: [...principal.permissions].sort(),
      };
    },
  );

  const Entry = z.object({
    id: z.string(),
    actorType: z.string(),
    actorId: z.string().nullable(),
    action: z.string(),
    aggregateType: z.string(),
    aggregateId: z.string(),
    before: z.unknown(),
    after: z.unknown(),
    requestId: z.string().nullable(),
    createdAt: z.iso.datetime(),
  });

  app.get(
    '/admin/audit',
    {
      config: { auth: { permission: 'audit:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listAudit',
        tags: ['admin'],
        querystring: z.object({
          actorId: Id.optional(),
          /** Matches the action or any action starting with it, e.g. `staff.` */
          action: z.string().max(100).optional(),
          aggregateType: z.string().max(64).optional(),
          aggregateId: Id.optional(),
          /** Cursor: the `nextBefore` of the page before (or a time: entries created before it). */
          before: auditCursor.schema.optional(),
        }),
        response: { 200: z.object({ entries: z.array(Entry), nextBefore: z.string().nullable() }) },
      },
    },
    async (request) => {
      const q = request.query;
      const cursor = q.before ? auditCursor.parse(q.before) : null;
      const rows = await db
        .select()
        .from(auditLog)
        .where(
          and(
            q.actorId ? eq(auditLog.actorId, q.actorId) : undefined,
            q.action ? like(auditLog.action, `${literal(q.action)}%`) : undefined,
            q.aggregateType ? eq(auditLog.aggregateType, q.aggregateType) : undefined,
            q.aggregateId ? eq(auditLog.aggregateId, q.aggregateId) : undefined,
            cursor?.id
              ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${cursor.at}, ${cursor.id})`
              : cursor
                ? lt(auditLog.createdAt, cursor.at)
                : undefined,
          ),
        )
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(PAGE + 1);
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        entries: page.map((row) => ({
          ...row,
          before: row.before ?? null,
          after: row.after ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
        nextBefore: rows.length > PAGE && last ? auditCursor.of(last) : null,
      };
    },
  );

  app.get(
    '/admin/orgs',
    {
      config: { auth: { permission: 'orgs:read', kinds: ['staff'] } },
      schema: {
        operationId: 'searchOrgs',
        tags: ['admin'],
        querystring: z.object({ q: z.string().trim().min(2).max(100) }),
        response: {
          200: z.object({
            orgs: z.array(
              z.object({
                id: z.string(),
                kind: z.string(),
                displayName: z.string(),
                status: z.string(),
                createdAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const rows = await db
        .select()
        .from(organisations)
        .where(
          request.query.q.startsWith('org_')
            ? eq(organisations.id, request.query.q)
            : ilike(organisations.displayName, `%${literal(request.query.q)}%`),
        )
        .orderBy(organisations.displayName)
        .limit(20);
      return {
        orgs: rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          displayName: row.displayName,
          status: row.status,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  );
}
