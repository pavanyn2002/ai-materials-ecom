'use server';
// Staff acting on a person's account (identity.md §5, FS-03): suspend, reactivate, or sign them
// out everywhere. Identity checks the permission again, ends the sessions and writes the audit row
// with the staff member as its actor; Ops checks first only to say a refusal in words. None of
// these routes takes a reason, so none is asked for.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../lib/messages';
import { isUserAction, USER_ACTIONS, type UserAction } from '../../../../lib/people';
import { can, identity, requireStaff } from '../../../../lib/server';

function call(token: string, action: UserAction, userId: string) {
  const api = identity(token);
  const params = { params: { path: { userId } } };
  switch (action) {
    case 'suspend':
      return api.POST('/admin/users/{userId}/suspend', params);
    case 'reactivate':
      return api.POST('/admin/users/{userId}/reactivate', params);
    case 'revoke':
      return api.POST('/admin/users/{userId}/sessions/revoke-all', params);
  }
}

export async function actOnUser(form: FormData) {
  const userId = String(form.get('userId') ?? '');
  if (!isId('usr', userId)) redirect('/search');
  const back = (params: { notice?: string; error?: string }): never =>
    redirect(withQuery(`/people/${userId}`, params));
  const action = String(form.get('action') ?? '');
  if (!isUserAction(action)) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, USER_ACTIONS[action].permission)) return back({ error: 'users_forbidden' });
  const { error } = await call(staff.token, action, userId);
  if (error) return back({ error: errorCode(error) });
  back({ notice: USER_ACTIONS[action].notice });
}
