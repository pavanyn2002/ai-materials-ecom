// A milestone's quality or handover check from the phone's queue (qc-snags-handover.md §7): sent
// on to core-api with the staff session and its client id, which files it once (Q2). core-api's
// status passes through: 201 filed, 200 already filed, a 4xx refusal with its code for the queue.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { ownerConflict } from '../../../../../../lib/field-outbox';
import { errorCode } from '../../../../../../lib/messages';
import { fromOps } from '../../../../../../lib/same-origin';
import { can, coreApi, staffOrNull } from '../../../../../../lib/server';

const PROJECT_ID = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;
const MILESTONE_ID = /^pms_[0-9A-HJKMNP-TV-Z]{26}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

const Body = z.object({
  clientId: z.uuid(),
  /** Who wrote it (R1-52 APP-4): never filed as whoever signed in on the phone next. */
  userId: z.string(),
  /** When the phone queued it; missing on checks queued before it was sent. */
  capturedAt: z.iso.datetime().optional(),
  // Shape only: core-api judges the results against the milestone's Exhibit A (Q3).
  results: z
    .array(
      z.object({
        itemKey: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
        outcome: z.enum(['pass', 'fail', 'na']),
        note: z.string().max(500).optional(),
        photoIds: z.array(z.string().regex(MEDIA_ID)).max(20).optional(),
      }),
    )
    .min(1)
    .max(60),
});

const answer = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; milestoneId: string }> },
) {
  if (!fromOps(request)) return answer({ error: 'forbidden' }, 403);
  const staff = await staffOrNull();
  if (!staff) return answer({ error: 'UNAUTHENTICATED' }, 401);
  if (!can(staff, 'projects:manage')) return answer({ error: 'forbidden' }, 403);
  const { projectId, milestoneId } = await params;
  if (!PROJECT_ID.test(projectId) || !MILESTONE_ID.test(milestoneId)) {
    return answer({ error: 'NOT_FOUND' }, 404);
  }
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return answer({ error: 'form' }, 422);
  const conflict = ownerConflict(body.data.userId, staff.userId);
  if (conflict) return answer({ error: conflict }, 409);

  const { clientId, capturedAt, results } = body.data;
  const res = await coreApi(staff.token)
    .POST('/admin/projects/{id}/milestones/{milestoneId}/qc', {
      params: { path: { id: projectId, milestoneId } },
      body: { clientId, results, ...(capturedAt ? { capturedAt } : {}) },
    })
    .catch(() => null);
  // core-api out of reach: the queue tries again later with the same id.
  if (!res) return answer({ error: 'UNAVAILABLE' }, 503);
  if (!res.data) return answer({ error: errorCode(res.error) }, res.response.status);
  const { check, snags } = res.data;
  return answer(
    { check: { id: check.id, failed: check.failed }, snags: snags.length },
    res.response.status,
  );
}
