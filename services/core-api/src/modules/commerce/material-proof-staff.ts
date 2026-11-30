// Ops' queue of test certificates across orders (docs/design/material-proof.md §4, §10 Q5; FG-11):
// a mismatch is recorded and shown to Ops, and nothing automatic follows, so Ops needs to find the
// mismatches (and the certificates nobody has checked) without opening order after order. Each
// certificate's standing is its latest check's outcome, as `standing` in the rules reads it.
// Read-only; the per-order read (`opsView`) shows a certificate's file and every check.
import type { Db } from '@platform/outbox';
import { and, desc, eq, isNotNull, isNull, lt, type SQL } from 'drizzle-orm';
import type { CheckerKind, CheckOutcome, Standing } from './material-proof-rules';
import {
  commerceCertificateChecks as k,
  commerceMaterialCertificates as c,
  type MaterialCertificate,
} from './schema-material-proof';

export interface QueueFilter {
  standing?: Standing | undefined;
  /** The page after this certificate (ids are time-ordered). */
  before?: string | undefined;
  limit: number;
}

export interface QueueRow {
  certificate: MaterialCertificate;
  latest: {
    outcome: CheckOutcome;
    batchSeen: string | null;
    documentSeen: boolean;
    markingSeen: boolean;
    note: string | null;
    checkerKind: CheckerKind;
    checkedAt: Date;
  } | null;
  standing: Standing;
}

export async function certificateQueue(
  db: Db,
  filter: QueueFilter,
): Promise<{ rows: QueueRow[]; next: string | null }> {
  // Each certificate's latest check (ties by id), as `latestCheck` picks it.
  const latest = db
    .selectDistinctOn([k.certificateId], {
      certificateId: k.certificateId,
      outcome: k.outcome,
      batchSeen: k.batchSeen,
      documentSeen: k.documentSeen,
      markingSeen: k.markingSeen,
      note: k.note,
      checkerKind: k.checkerKind,
      checkedAt: k.checkedAt,
    })
    .from(k)
    .orderBy(k.certificateId, desc(k.checkedAt), desc(k.id))
    .as('latest');
  const byStanding: Record<Standing, SQL | undefined> = {
    withdrawn: isNotNull(c.withdrawnAt),
    unchecked: and(isNull(c.withdrawnAt), isNull(latest.certificateId)),
    matches: and(isNull(c.withdrawnAt), eq(latest.outcome, 'matches')),
    mismatch: and(isNull(c.withdrawnAt), eq(latest.outcome, 'mismatch')),
  };
  const found = await db
    .select({
      certificate: c,
      latest: {
        certificateId: latest.certificateId,
        outcome: latest.outcome,
        batchSeen: latest.batchSeen,
        documentSeen: latest.documentSeen,
        markingSeen: latest.markingSeen,
        note: latest.note,
        checkerKind: latest.checkerKind,
        checkedAt: latest.checkedAt,
      },
    })
    .from(c)
    .leftJoin(latest, eq(latest.certificateId, c.id))
    .where(
      and(
        filter.standing ? byStanding[filter.standing] : undefined,
        filter.before ? lt(c.id, filter.before) : undefined,
      ),
    )
    .orderBy(desc(c.id))
    .limit(filter.limit + 1);
  const page = found.slice(0, filter.limit);
  return {
    rows: page.map(({ certificate, latest: last }) => {
      const check = last?.certificateId ? last : null;
      return {
        certificate,
        latest: check && {
          outcome: check.outcome!,
          batchSeen: check.batchSeen,
          documentSeen: check.documentSeen!,
          markingSeen: check.markingSeen!,
          note: check.note,
          checkerKind: check.checkerKind!,
          checkedAt: check.checkedAt!,
        },
        standing: certificate.withdrawnAt ? 'withdrawn' : (check?.outcome ?? 'unchecked'),
      };
    }),
    next: found.length > filter.limit ? page.at(-1)!.certificate.id : null,
  };
}
