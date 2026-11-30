'use server';
// A provider instance's test connection (adaptability.md §8.1; config-console-screens.md): sent
// to core-api's route as the staff member (providers:manage, ten a minute a person), which reads
// the instance's secret itself and answers ok or a safe reason: never a secret, a setting or the
// provider's own words. The browser never calls a provider. The answer comes back in the URL as
// the instance and the reason.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { testReason } from '../../../../lib/config-console';
import { customiseError, customisePath, ITEM_ID } from '../../../../lib/customise';
import { withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PROVIDERS = '/settings/providers';

/** Back to the providers page, or to the instance's own history page in Customise. */
const backTo = (value: unknown) => (value === PROVIDERS ? PROVIDERS : customisePath(value));

/** core-api's answer: ok or a safe reason, or the refusal as a code. */
async function test(
  token: string,
  itemId: string,
): Promise<{ result: string } | { refused: string }> {
  try {
    const { data, error } = await coreApi(token).POST('/admin/customise/providers/{itemId}/test', {
      params: { path: { itemId } },
    });
    if (error || !data) return { refused: customiseError(error) };
    return { result: data.ok ? 'ok' : testReason(data.reason) };
  } catch {
    return { refused: 'customise_unavailable' };
  }
}

export async function testProvider(form: FormData) {
  const back = backTo(form.get('returnTo'));
  const itemId = form.get('itemId');
  if (typeof itemId !== 'string' || !ITEM_ID.test(itemId)) {
    redirect(withQuery(back, { error: 'form' }));
  }
  const staff = await requireStaff();
  if (!can(staff, 'providers:manage')) redirect(withQuery(back, { error: 'providers_forbidden' }));
  const answer = await test(staff.token, itemId as string);
  if ('refused' in answer) redirect(withQuery(back, { error: answer.refused }));
  const result = 'result' in answer ? answer.result : 'failed';
  revalidatePath(PROVIDERS);
  redirect(`${withQuery(back, { tested: itemId as string, result })}#tested`);
}
