// Payments' audit log for Ops (docs/design/ops-finance.md §4), the same route as Identity's and
// core-api's: filters, newest first, and a cursor. Entries were masked for personal data when written.
import { auditLog } from '@platform/db-kit';
import type { ZodApp } from '@platform/http';
import type { Db } from '@platform/outbox';
import { and, desc, eq, like, lt, sql } from 'drizzle-orm';
import { z } from 'zod';

const PAGE = 50;
const Id = z.string().max(64);

/** `%` and `_` typed into a search box are literal characters, not wildcards. */
const literal = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The audit list's cursor: the last entry's time and id (`<time>|<id>`), so entries written in the
 * same millisecond as the page's last one are not skipped (a refund and its hold are audited in
 * one transaction). A bare time, the older form, still reads. As core-api's and Identity's.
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
}
