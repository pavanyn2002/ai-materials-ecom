'use server';
// The visualiser's room scenes (room-visualiser.md §3, §4): add one (a catalogue photo uploaded
// through Media, or one already uploaded by its media id) as a draft; save its name, room, place
// and marked surfaces; put it on the site or retire it. Each checks catalogue:manage, calls
// core-api as the staff member (which checks V1 and V2 again and audits the change) and comes back
// with a notice or the refusal as a code. A refused save of the scene answers its form instead,
// with each problem naming its surface, so the marking on the page is not lost.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  isSceneStatus,
  readScene,
  SCENE_ID,
  sceneProblems,
  surfaceIssues,
  visualiserError,
} from '../../../../lib/visualiser';

/** What a refused save tells the scene's form: the refusal's code and each surface's problem. */
export type SceneSaveState = { error: string; problems: string[] } | null;

const LIST = '/catalogue/scenes';
const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const go = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(path, params));

async function manager(back: string) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) go(back, { error: 'catalogue_forbidden' });
  return coreApi(staff.token);
}

const sceneFields = (form: FormData) => ({
  name: text(form, 'name'),
  room: text(form, 'room'),
  // A typed media id takes the place of the uploaded one, as on other catalogue images.
  imageId: text(form, 'imageIdTyped').trim() || text(form, 'imageId'),
  position: text(form, 'position'),
  surfaces: text(form, 'surfaces'),
});

export async function addScene(form: FormData) {
  const api = await manager(LIST);
  const read = readScene({ ...sceneFields(form), surfaces: '[]' });
  if (!read.ok) return go(LIST, { error: read.error });
  const { data, error } = await api.POST('/admin/catalogue/visualiser/scenes', { body: read.body });
  if (!data) return go(LIST, { error: visualiserError(errorCode(error)) });
  revalidatePath(LIST);
  go(`${LIST}/${data.id}`, { notice: 'scene_added' });
}

export async function saveScene(_state: SceneSaveState, form: FormData): Promise<SceneSaveState> {
  const id = text(form, 'id');
  if (!SCENE_ID.test(id)) redirect(LIST);
  const page = `${LIST}/${id}`;
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return { error: 'catalogue_forbidden', problems: [] };
  const read = readScene(sceneFields(form));
  if (!read.ok) return { error: read.error, problems: [] };
  const issues = surfaceIssues(read.body.surfaces);
  if (issues.length > 0) return { error: 'SCENE_INVALID', problems: issues };
  const { error } = await coreApi(staff.token).PUT('/admin/catalogue/visualiser/scenes/{id}', {
    params: { path: { id } },
    body: read.body,
  });
  if (error) {
    return {
      error: visualiserError(errorCode(error)),
      problems: sceneProblems(error.error.details, read.body.surfaces),
    };
  }
  revalidatePath(LIST);
  return go(page, { notice: 'scene_saved' });
}

export async function changeSceneStatus(form: FormData) {
  const id = text(form, 'id');
  if (!SCENE_ID.test(id)) redirect(LIST);
  const page = `${LIST}/${id}`;
  const api = await manager(page);
  const status = text(form, 'status');
  if (!isSceneStatus(status) || status === 'draft') return go(page, { error: 'form' });
  const { error } = await api.POST('/admin/catalogue/visualiser/scenes/{id}/status', {
    params: { path: { id } },
    body: { status },
  });
  if (error) return go(page, { error: visualiserError(errorCode(error)) });
  revalidatePath(LIST);
  go(page, { notice: status === 'active' ? 'scene_active' : 'scene_retired' });
}
