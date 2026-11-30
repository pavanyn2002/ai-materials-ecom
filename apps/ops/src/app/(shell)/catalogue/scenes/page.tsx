// The visualiser's room scenes (room-visualiser.md §2, §4): each with its photo, room, surfaces and
// whether the site shows it, in the site's order; and a new one added from an uploaded photo. The
// site shows a scene once it is on the site with a ready photo and a marked surface (V1).
// In the admin's list-and-modal look (TF-UI-40): the scenes in a list card, adding one in a
// dialog the URL opens.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CatalogueImages } from '../../../../components/catalogue-images';
import { ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, EmptyState, Input, Select, TableScroll } from '../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { ROOM_OPTIONS, roomLabel, SCENE_NAME, SCENE_STATUS } from '../../../../lib/visualiser';
import { CatalogueTabs } from '../tabs';
import { addScene } from './actions';

export const metadata: Metadata = { title: 'Room scenes' };

const PATH = '/catalogue/scenes';
const ADD = 'add';

function AddDialog({ closeHref }: { closeHref: string }) {
  return (
    <RouteDialog
      dialog={ADD}
      title="Add a scene"
      description="A photo of a room with a clear floor and walls. It is public on the site."
      closeHref={closeHref}
    >
      <form action={addScene} className={DIALOG_FORM}>
        <CatalogueImages name="imageId" legend="Room photo" max={1} initial={[]} />
        <Input
          label="Name"
          name="name"
          required
          minLength={SCENE_NAME.min}
          maxLength={SCENE_NAME.max}
          hint="What shoppers see, like: Bright living room"
        />
        <Select
          label="Room"
          name="room"
          required
          placeholder="Choose a room"
          options={ROOM_OPTIONS}
        />
        <Input
          label="Place in the list (optional)"
          name="position"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={5}
          hint="Lower comes first on the site."
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Add scene</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}

export default async function ScenesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/catalogue/visualiser/scenes');
  if (!res.data) throw new Error(`room scenes: HTTP ${res.response.status}`);
  const scenes = res.data.scenes;
  const live = scenes.filter((s) => s.status === 'active').length;
  const canManage = can(staff, 'catalogue:manage');
  const open = canManage ? openDialog(query) : undefined;
  const closeHref = dialogHref(PATH, query);
  return (
    <Page>
      <CatalogueTabs current="scenes" />
      <OpsHead
        title="Room scenes"
        lede="The preset rooms of the visualiser: a photo of a clear room with its floor and walls marked, so shoppers see a tile, laminate, wallpaper or paint laid at its real size."
        counts={[{ key: 'live', value: live, label: 'on the site' }]}
        actions={
          canManage ? (
            <DialogLink href={dialogHref(PATH, query, ADD)} dialog={ADD}>
              Add a scene
            </DialogLink>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard>
        {scenes.length === 0 ? (
          <EmptyState
            title="No scenes yet"
            body="Add a photo of a room whose floor and walls are clear of furniture."
          />
        ) : (
          <TableScroll label={`Room scenes: ${scenes.length}`}>
            <table>
              <caption>Room scenes: {scenes.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Photo</th>
                  <th scope="col">Scene</th>
                  <th scope="col">Room</th>
                  <th scope="col">Surfaces</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {scenes.map((scene) => {
                  const status = SCENE_STATUS[scene.status];
                  return (
                    <tr key={scene.id}>
                      <td>
                        <img
                          className="h-16 w-24 max-w-none rounded-sm border border-border object-cover"
                          src={`/files/${scene.imageId}`}
                          alt=""
                          width={96}
                          height={64}
                        />
                      </td>
                      <td>
                        <Link href={`/catalogue/scenes/${scene.id}`} className={ROW_LINK}>
                          {scene.name}
                        </Link>
                      </td>
                      <td>{roomLabel(scene.room)}</td>
                      <td>{scene.surfaces.map((s) => s.label).join(', ') || 'None marked'}</td>
                      <td>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {open === ADD && <AddDialog closeHref={closeHref} />}
    </Page>
  );
}
