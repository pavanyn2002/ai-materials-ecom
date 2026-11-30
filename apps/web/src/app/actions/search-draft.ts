'use server';
// Search filters drafted from a sentence (docs/design/grounded-assistance.md §3.4; plan
// TD-20): the shopper's sentence sent to core-api as the signed-in customer, and its draft (or the
// reason there is none) answered as the form's state. Nothing is searched here: the shopper
// applies the draft by following its link, and Search answers as for any query.
import { coreApi, sessionToken } from '../../lib/account/session';
import {
  MAX_SENTENCE,
  MIN_SENTENCE,
  readSearchDraft,
  type SearchDraftState,
} from '../../lib/storefront/search-draft';

export async function draftSearchFilters(
  _previous: SearchDraftState,
  form: FormData,
): Promise<SearchDraftState> {
  const sentence = String(form.get('sentence') ?? '').trim();
  if (sentence.length < MIN_SENTENCE || sentence.length > MAX_SENTENCE) {
    return { draft: null, reason: 'sentence' };
  }
  const token = await sessionToken();
  if (!token) return { draft: null, reason: 'sign_in' };
  try {
    const { data, response } = await coreApi(token).POST('/v1/catalogue/search-draft', {
      body: { sentence },
    });
    if (response.status === 401) return { draft: null, reason: 'sign_in' };
    return readSearchDraft(data);
  } catch {
    return { draft: null, reason: 'failed' };
  }
}
