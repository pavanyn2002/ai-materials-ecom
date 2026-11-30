// Payments' audit log for Ops (docs/design/ops-finance.md §4), the same route as Identity's and
// core-api's: filters, newest first, and a cursor. Entries were masked for personal data when written.
import { auditLog } from '@platform/db-kit';
import type { ZodApp } from '@platform/http';
import type { Db } from '@platform/outbox';
import { and, desc, eq, like, lt } from 'drizzle-orm';
import { z } from 'zod';

const PAGE = 50;
const Id = z.string().max(64);

/** `%` and `_` typed into a search box are literal characters, not wildcards. */
const literal = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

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

export function registerAuditRoutes(app: ZodApp, db: Db): void {
  app.get(
    '/admin/audit',
    {
      config: { auth: { permission: 'audit:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listPaymentsAudit',
        tags: ['admin'],
        querystring: z.object({
          actorId: Id.optional(),
          /** Matches the action or any action starting with it, e.g. `refund.` */
          action: z.string().max(100).optional(),
          aggregateType: z.string().max(64).optional(),
          aggregateId: Id.optional(),
          /** Cursor: entries created before this time. */
          before: z.iso.datetime().optional(),
        }),
        response: { 200: z.object({ entries: z.array(Entry), nextBefore: z.string().nullable() }) },
      },
    },
    async (request) => {
      const q = request.query;
      const rows = await db
        .select()
        .from(auditLog)
        .where(
          and(
            q.actorId ? eq(auditLog.actorId, q.actorId) : undefined,
            q.action ? like(auditLog.action, `${literal(q.action)}%`) : undefined,
            q.aggregateType ? eq(auditLog.aggregateType, q.aggregateType) : undefined,
            q.aggregateId ? eq(auditLog.aggregateId, q.aggregateId) : undefined,
            q.before ? lt(auditLog.createdAt, new Date(q.before)) : undefined,
          ),
        )
        .orderBy(desc(auditLog.createdAt))
        .limit(PAGE + 1);
      const page = rows.slice(0, PAGE);
      return {
        entries: page.map((row) => ({
          ...row,
          before: row.before ?? null,
          after: row.after ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
        nextBefore: rows.length > PAGE ? (page.at(-1)?.createdAt.toISOString() ?? null) : null,
      };
    },
  );
}
