// One room scene (room-visualiser.md §2, §3): its name, room, place and photo, its floor and walls
// marked on the photo (V2), and putting it on the site or retiring it (V1).
// In the admin's look (TF-UI-40): the admin's record page, the scene's long form on the page
// in the main column and its state in the side one.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  FIELDSET,
  LEGEND,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  STEP_FORM,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, Card, EmptyState } from '../../../../../components/kit';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { SCENE_ID, SCENE_STATUS, sceneMoves } from '../../../../../lib/visualiser';
import { changeSceneStatus } from '../actions';
import { SceneForm } from './scene-form';

export const metadata: Metadata = { title: 'Room scene' };

const BACK = { href: '/catalogue/scenes', label: 'Room scenes' };

const MOVE_LABELS = { active: 'Put it on the site', retired: 'Retire it', draft: '' } as const;

export default async function ScenePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const { id } = await params;
  if (!SCENE_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/catalogue/visualiser/scenes/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) {
    return (
      <Page>
        <OpsHead back={BACK} title="Room scene" />
        <Card>
          <EmptyState title="No such scene" body={`No room scene has the id ${id}.`} />
        </Card>
      </Page>
    );
  }
  if (!res.data) throw new Error(`room scene: HTTP ${res.response.status}`);
  const scene = res.data;
  const status = SCENE_STATUS[scene.status];
  const canManage = can(staff, 'catalogue:manage');
  return (
    <Page>
      <OpsHead
        back={BACK}
        title={scene.name}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={<code className={CODE}>{scene.id}</code>}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card
            title="The scene"
            description="Mark each surface’s corners in order: top left, top right, bottom right, bottom left of the real floor or wall. Give its real size so tiles show at their real scale."
          >
            {canManage ? (
              <SceneForm scene={scene} photoUrl={scene.image ? `/files/${scene.imageId}` : null} />
            ) : (
              <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-ink">
                {scene.surfaces.map((s) => (
                  <li key={s.key}>
                    {s.label}: {s.widthMm} × {s.heightMm} mm
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        {canManage && (
          <aside className={RECORD_COLUMN} aria-label="State">
            <Card title="On the site" description="Only scenes on the site are shown to shoppers.">
              <form action={changeSceneStatus} className={STEP_FORM}>
                <input type="hidden" name="id" value={scene.id} />
                <fieldset className={FIELDSET}>
                  <legend className={LEGEND}>Move to</legend>
                  {sceneMoves(scene.status).map((to) => (
                    <label key={to} className={CHECK}>
                      <input type="radio" name="status" value={to} required className={CHECK_BOX} />
                      <span>{MOVE_LABELS[to]}</span>
                    </label>
                  ))}
                </fieldset>
                <Button type="submit" variant="secondary">
                  Change state
                </Button>
              </form>
            </Card>
          </aside>
        )}
      </div>
    </Page>
  );
}
