// The audit list's cursor (ops-operations.md O2): the last entry's time and id, so entries that
// share a millisecond with a page's last one come on the next page. No database.
import { describe, expect, it } from 'vitest';
import { auditCursor } from '../src/audit-routes';

describe('the audit cursor', () => {
  it('carries the last entry’s time and id, and reads them back', () => {
    const row = { createdAt: new Date('2026-12-08T18:30:00.123Z'), id: 'aud_01HZX-9_b' };
    const cursor = auditCursor.of(row);
    expect(cursor).toBe('2026-12-08T18:30:00.123Z|aud_01HZX-9_b');
    expect(auditCursor.schema.safeParse(cursor).success).toBe(true);
    expect(auditCursor.parse(cursor)).toEqual({ at: row.createdAt, id: row.id });
  });

  it('still reads a bare time, the older cursor', () => {
    expect(auditCursor.schema.safeParse('2026-12-08T18:30:00.123Z').success).toBe(true);
    expect(auditCursor.parse('2026-12-08T18:30:00Z')).toEqual({
      at: new Date('2026-12-08T18:30:00.000Z'),
      id: null,
    });
  });

  it.each([
    'yesterday',
    '2026-12-08',
    '2026-13-45T00:00:00Z',
    '2026-12-08T18:30:00Z|',
    "2026-12-08T18:30:00Z|a'b",
    '|aud_1',
  ])('refuses %s', (value) => {
    expect(auditCursor.schema.safeParse(value).success).toBe(false);
  });
});
