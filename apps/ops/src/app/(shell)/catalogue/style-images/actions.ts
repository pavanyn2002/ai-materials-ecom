'use server';
// The style quiz's photos (style-quiz.md §4): add one (a catalogue image uploaded through Media, or
// one already uploaded by its media id) with its style, room and words; change those or retire it.
// Each checks catalogue:manage, calls core-api as the staff member (which checks the tags against
// the active lists, ST1, and audits the change) and comes back with a notice or the refusal.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  isImageStatus,
  readNewStyleImage,
  readStyleImage,
  STYLE_IMAGE_ID,
  styleError,
} from '../../../../lib/style';

const PAGE = '/catalogue/style-images';
const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const go = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

async function manager() {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) go({ error: 'catalogue_forbidden' });
  return coreApi(staff.token);
}

const tagsOf = (form: FormData) => ({
  style: text(form, 'style'),
  room: text(form, 'room'),
  alt: text(form, 'alt'),
});

export async function addStyleImage(form: FormData) {
  const api = await manager();
  // A typed media id takes the place of the uploaded one, as on other catalogue images.
  const mediaId = text(form, 'mediaIdTyped').trim() || text(form, 'mediaId');
  const read = readNewStyleImage({ ...tagsOf(form), mediaId });
  if (!read.ok) return go({ error: read.error });
  const { error } = await api.POST('/admin/growth/style-images', { body: read.body });
  if (error) return go({ error: styleError(errorCode(error)) });
  revalidatePath(PAGE);
  go({ notice: 'style_image_added' });
}

export async function saveStyleImage(form: FormData) {
  const id = text(form, 'id');
  if (!STYLE_IMAGE_ID.test(id)) redirect(PAGE);
  const api = await manager();
  const read = readStyleImage(tagsOf(form));
  if (!read.ok) return go({ error: read.error });
  const status = text(form, 'status');
  if (!isImageStatus(status)) return go({ error: 'form' });
  const { error } = await api.PUT('/admin/growth/style-images/{id}', {
    params: { path: { id } },
    body: { ...read.body, status },
  });
  if (error) return go({ error: styleError(errorCode(error)) });
  revalidatePath(PAGE);
  go({ notice: 'style_image_saved' });
}
