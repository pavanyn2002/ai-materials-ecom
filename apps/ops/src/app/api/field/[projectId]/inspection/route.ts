// A field inspection report from the phone's queue (field-mode.md §3, §6): sent on to core-api
// with the staff session and its client id, which files it once (F1). core-api's status passes
// through: 201 filed, 200 already filed, a 4xx refusal with its code for the queue to judge.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { ownerConflict } from '../../../../../lib/field-outbox';
import { errorCode } from '../../../../../lib/messages';
import {
  dimensionOk,
  MAX_ROOM_PHOTOS,
  MAX_ROOMS,
  MIN_ROOM_PHOTOS,
  ROOM_NAME_MAX,
  ROOM_NOTE_MAX,
} from '../../../../../lib/room-survey';
import { fromOps } from '../../../../../lib/same-origin';
import { can, coreApi, staffOrNull } from '../../../../../lib/server';

const PROJECT_ID = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;

const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

const Dimension = z.string().refine(dimensionOk);

const Survey = z.object({
  unit: z.enum(['ft', 'm']),
  rooms: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(ROOM_NAME_MAX),
        lengthText: Dimension,
        widthText: Dimension,
        heightText: Dimension,
        damp: z.boolean(),
        cracks: z.boolean(),
        levelling: z.boolean(),
        photos: z.array(z.string().regex(MEDIA_ID)).min(MIN_ROOM_PHOTOS).max(MAX_ROOM_PHOTOS),
        note: z.string().max(ROOM_NOTE_MAX).optional(),
      }),
    )
    .min(1)
    .max(MAX_ROOMS),
});

const Body = z.object({
  clientId: z.uuid(),
  /** Who wrote it (R1-52 APP-4): never filed as whoever signed in on the phone next. */
  userId: z.string(),
  // Shape only: core-api judges the answers against the checklist.
  answers: z.record(
    z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    z.union([z.boolean(), z.number(), z.string().max(4000), z.array(z.string()).max(40)]),
  ),
  /** The room survey (inspection-reports.md §2), shape only: core-api checks the photos (R4). */
  survey: Survey.optional(),
});

const answer = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
) {
  if (!fromOps(request)) return answer({ error: 'forbidden' }, 403);
  const staff = await staffOrNull();
  if (!staff) return answer({ error: 'UNAUTHENTICATED' }, 401);
  if (!can(staff, 'projects:manage')) return answer({ error: 'forbidden' }, 403);
  const { projectId } = await params;
  if (!PROJECT_ID.test(projectId)) return answer({ error: 'NOT_FOUND' }, 404);
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return answer({ error: 'form' }, 422);
  const conflict = ownerConflict(body.data.userId, staff.userId);
  if (conflict) return answer({ error: conflict }, 409);

  const { clientId, answers, survey } = body.data;
  const res = await coreApi(staff.token)
    .POST('/admin/projects/{id}/inspection', {
      params: { path: { id: projectId } },
      body: { clientId, answers, ...(survey ? { survey } : {}) },
    })
    .catch(() => null);
  // core-api out of reach: the queue tries again later with the same id.
  if (!res) return answer({ error: 'UNAVAILABLE' }, 503);
  if (!res.data) return answer({ error: errorCode(res.error) }, res.response.status);
  const { inspection } = res.data;
  return answer(
    { inspection: { id: inspection.id, complete: inspection.complete } },
    res.response.status,
  );
}
